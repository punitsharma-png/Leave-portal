import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { type LeavePlan, Prisma, type Request } from '@prisma/client';
import { ApprovalRoutingService } from '../approvals/approval-routing.service';
import { AuditService, type Db } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { DomainEventsService } from '../events/domain-events.service';
import {
  PlanApprovedEvent,
  PlanAutoApprovalReminderEvent,
  PlanAutoApprovalSkippedEvent,
  PlanAutoApprovedEvent,
  PlanCancelledEvent,
  PlanRejectedEvent,
} from '../events/plan.event';
import { HolidayCalendarService } from '../holidays/holiday-calendar.service';
import { PrismaService } from '../prisma/prisma.service';
import { RequestDecisionsService } from '../requests/request-decisions.service';
import { storedDaysByYear } from '../requests/request-days';
import type { IssueCode } from '../requests/request-rules';
import { RequestsService } from '../requests/requests.service';
import { monthsTouched, WfhLimitService } from '../requests/wfh-limit.service';
import { SettingsService } from '../settings/settings.service';
import { heldKey, PlanEvaluator } from './plan-evaluator.service';
import { PlanScheduler } from './plan-scheduler.service';
import type { SegmentDraft } from './plan-segments';
import { PLAN_INCLUDE, type PlanView, toPlanView } from './plan-view';

/** Rules re-checked before an automatic approval (anything else was settled at submission). */
const REVALIDATED: ReadonlySet<IssueCode> = new Set(['INSUFFICIENT_BALANCE', 'OVERLAP']);

export type AutoApproveOutcome =
  | { status: 'approved' }
  | { status: 'skipped'; reason: string }
  | { status: 'early'; at: Date }
  | { status: 'noop'; why: string };

/**
 * One decision for a whole plan. Every transition locks the plan row and all its segments
 * (SELECT ... FOR UPDATE), so a plan can never be decided twice, even when an approver and the
 * auto-approval job race. Per-segment balance and status changes reuse
 * RequestDecisionsService.transitionInTx, exactly as for single requests.
 */
@Injectable()
export class PlanDecisionsService {
  private readonly logger = new Logger(PlanDecisionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly decisions: RequestDecisionsService,
    private readonly requests: RequestsService,
    private readonly routing: ApprovalRoutingService,
    private readonly audit: AuditService,
    private readonly events: DomainEventsService,
    private readonly evaluator: PlanEvaluator,
    private readonly scheduler: PlanScheduler,
    private readonly settings: SettingsService,
    private readonly calendar: HolidayCalendarService,
    private readonly wfhLimit: WfhLimitService,
  ) {}

  // ------------------------------------------------------------ locking helpers

  private async lockPlan(tx: Db, id: string): Promise<LeavePlan> {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "LeavePlan" WHERE id = ${id} FOR UPDATE`);
    const plan = await tx.leavePlan.findUnique({ where: { id } });
    if (!plan) throw new NotFoundException('Plan not found');
    return plan;
  }

  private async lockSegments(tx: Db, planId: string): Promise<Request[]> {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Request" WHERE "planId" = ${planId} ORDER BY id FOR UPDATE`,
    );
    return tx.request.findMany({ where: { planId }, orderBy: { startDate: 'asc' } });
  }

  private async view(id: string, db: Db = this.prisma): Promise<PlanView> {
    return toPlanView(
      await db.leavePlan.findUniqueOrThrow({ where: { id }, include: PLAN_INCLUDE }),
    );
  }

  // ------------------------------------------------------------ manual decisions

  approve(actor: AuthUser, planId: string, comment: string | null): Promise<PlanView> {
    return this.decide('approve', actor, planId, comment);
  }

  reject(actor: AuthUser, planId: string, comment: string): Promise<PlanView> {
    if (!comment.trim()) throw new BadRequestException('A comment is required to reject a plan');
    return this.decide('reject', actor, planId, comment);
  }

  private async decide(
    decision: 'approve' | 'reject',
    actor: AuthUser,
    planId: string,
    comment: string | null,
  ): Promise<PlanView> {
    const { event, view } = await this.prisma.$transaction(async (tx) => {
      const plan = await this.lockPlan(tx, planId);
      if (plan.status !== 'PENDING') {
        throw new ConflictException(`This plan was already ${plan.status.toLowerCase()}`);
      }
      const check = await this.routing.check(
        actor,
        await this.routing.requester(plan.userId, tx),
        tx,
      );
      if (!check.allowed) throw new ForbiddenException(check.reason);

      const segments = await this.lockSegments(tx, planId);
      for (const segment of segments.filter((s) => s.status === 'PENDING')) {
        await this.decisions.transitionInTx(tx, segment, decision, {
          approverId: actor.id,
          comment,
          planId,
        });
      }
      await tx.leavePlan.update({
        where: { id: planId },
        data: {
          status: decision === 'approve' ? 'APPROVED' : 'REJECTED',
          decidedAt: new Date(),
          decidedById: actor.id,
          decisionNote: comment,
        },
      });
      await this.audit.log(
        {
          actorId: actor.id,
          action: decision === 'approve' ? 'plan.approved' : 'plan.rejected',
          entityType: 'LeavePlan',
          entityId: planId,
          metadata: {
            comment,
            requesterId: plan.userId,
            segments: segments.length,
            totalDays: segments.reduce((sum, s) => sum + Number(s.totalDays), 0),
            ...(check.selfApproval ? { selfApproval: true } : {}),
          },
        },
        tx,
      );
      const event =
        decision === 'approve'
          ? new PlanApprovedEvent(planId, plan.userId, actor.id)
          : new PlanRejectedEvent(planId, plan.userId, actor.id);
      await this.events.recordInTx(tx, event);
      return { event, view: await this.view(planId, tx) };
    });
    void this.scheduler.cancel(planId);
    this.events.publish(event);
    return view;
  }

  /**
   * Employees cancel their own PENDING plan (holds released). An APPROVED plan can be cancelled
   * only by an approver (per routing, with a comment); used leave is refunded.
   */
  async cancel(actor: AuthUser, planId: string, comment: string | null): Promise<PlanView> {
    const { event, view } = await this.prisma.$transaction(async (tx) => {
      const plan = await this.lockPlan(tx, planId);
      if (plan.status === 'PENDING') {
        if (plan.userId !== actor.id)
          throw new ForbiddenException('You can only cancel your own plans');
      } else if (plan.status === 'APPROVED') {
        if (!actor.permissions.includes('approvals.manage')) {
          throw new ForbiddenException(
            'Approved plans can only be cancelled by an approver. Contact HR.',
          );
        }
        if (!comment)
          throw new BadRequestException('A comment is required to cancel an approved plan');
        const check = await this.routing.check(
          actor,
          await this.routing.requester(plan.userId, tx),
          tx,
        );
        if (!check.allowed) throw new ForbiddenException(check.reason);
      } else {
        throw new ConflictException(`This plan is already ${plan.status.toLowerCase()}`);
      }

      const segments = await this.lockSegments(tx, planId);
      if (plan.status === 'PENDING') {
        const pending = segments.filter((s) => s.status === 'PENDING');
        for (const segment of pending) {
          await tx.request.update({ where: { id: segment.id }, data: { status: 'CANCELLED' } });
          await this.requests.releasePendingInTx(tx, segment);
        }
        const wfh = pending.filter((s) => s.type === 'WFH');
        if (wfh.length > 0) await this.wfhLimit.recompute(tx, plan.userId, monthsTouched(...wfh));
      } else {
        for (const segment of segments.filter((s) => s.status === 'APPROVED')) {
          await this.decisions.transitionInTx(tx, segment, 'reverse', {
            approverId: actor.id,
            comment,
            planId,
          });
        }
      }
      await tx.leavePlan.update({
        where: { id: planId },
        data: {
          status: 'CANCELLED',
          decidedAt: new Date(),
          decidedById: plan.status === 'APPROVED' ? actor.id : null,
          decisionNote: comment,
        },
      });
      await this.audit.log(
        {
          actorId: actor.id,
          action: 'plan.cancelled',
          entityType: 'LeavePlan',
          entityId: planId,
          metadata: { previousStatus: plan.status, comment, requesterId: plan.userId },
        },
        tx,
      );
      const event = new PlanCancelledEvent(planId, plan.userId, actor.id);
      await this.events.recordInTx(tx, event);
      return { event, view: await this.view(planId, tx) };
    });
    void this.scheduler.cancel(planId);
    this.events.publish(event);
    return view;
  }

  // ------------------------------------------------------------ automatic

  /**
   * The auto-approval job (and the sweeper). Idempotent: anything but a PENDING plan past its
   * deadline is a no-op. Re-checks balance and overlap first; if they no longer pass (and the
   * rules are enforced), it records why and leaves the plan for a human.
   */
  async autoApprove(planId: string, now: Date = new Date()): Promise<AutoApproveOutcome> {
    if (!this.settings.get('plannedLeaveAutoApproveEnabled')) {
      return { status: 'noop', why: 'auto-approval is off' };
    }
    const existing = await this.prisma.leavePlan.findUnique({ where: { id: planId } });
    if (!existing) return { status: 'noop', why: 'plan not found' };

    const result = await this.prisma.$transaction(async (tx) => {
      await this.requests.lockEmployee(tx, existing.userId);
      const plan = await this.lockPlan(tx, planId);
      if (plan.status !== 'PENDING')
        return {
          outcome: { status: 'noop', why: `plan is ${plan.status.toLowerCase()}` } as const,
        };
      if (!plan.autoApproveAt) return { outcome: { status: 'noop', why: 'no deadline' } as const };
      if (plan.autoApproveSkippedReason)
        return { outcome: { status: 'noop', why: 'skipped earlier' } as const };
      if (now < plan.autoApproveAt)
        return { outcome: { status: 'early', at: plan.autoApproveAt } as const };

      const segments = (await this.lockSegments(tx, planId)).filter((s) => s.status === 'PENDING');
      const blocking = await this.revalidate(tx, plan, segments);
      if (blocking.length > 0) {
        const reason = blocking.join('; ').slice(0, 1000);
        await tx.leavePlan.update({
          where: { id: planId },
          data: { autoApproveSkippedReason: reason },
        });
        await this.audit.log(
          {
            actorId: null,
            action: 'plan.auto_approval_skipped',
            entityType: 'LeavePlan',
            entityId: planId,
            metadata: { reason, requesterId: plan.userId },
          },
          tx,
        );
        const event = new PlanAutoApprovalSkippedEvent(planId, plan.userId, reason);
        await this.events.recordInTx(tx, event);
        return { outcome: { status: 'skipped', reason } as const, event };
      }

      for (const segment of segments) {
        await this.decisions.transitionInTx(tx, segment, 'approve', {
          approverId: null,
          comment: null,
          planId,
          isAutomatic: true,
        });
      }
      await tx.leavePlan.update({
        where: { id: planId },
        data: { status: 'APPROVED', autoApproved: true, decidedAt: now, decidedById: null },
      });
      await this.audit.log(
        {
          actorId: null,
          action: 'plan.auto_approved',
          entityType: 'LeavePlan',
          entityId: planId,
          metadata: {
            requesterId: plan.userId,
            segments: segments.length,
            deadline: plan.autoApproveAt.toISOString(),
          },
        },
        tx,
      );
      const event = new PlanAutoApprovedEvent(planId, plan.userId, null);
      await this.events.recordInTx(tx, event);
      return { outcome: { status: 'approved' } as const, event };
    });

    if ('event' in result && result.event) {
      void this.scheduler.cancel(planId);
      this.events.publish(result.event);
    }
    return result.outcome;
  }

  /** Blocking messages of the re-check (balance, overlap), measured as at submission. */
  private async revalidate(tx: Db, plan: LeavePlan, segments: Request[]): Promise<string[]> {
    if (segments.length === 0) return [];
    const rules = await this.calendar.rulesFor(plan.startDate, plan.endDate, tx);
    const held = new Map<string, number>();
    for (const s of segments) {
      if (s.type !== 'LEAVE' || s.leaveTypeId === null) continue;
      for (const [year, days] of storedDaysByYear(
        { ...s, totalDays: Number(s.totalDays) },
        rules,
      )) {
        const key = heldKey(s.leaveTypeId, year);
        held.set(key, (held.get(key) ?? 0) + days);
      }
    }
    const drafts: SegmentDraft[] = segments.map((s) => ({
      type: s.type,
      leaveTypeId: s.leaveTypeId,
      isHalfDay: s.isHalfDay,
      halfDaySession: s.halfDaySession,
      startDate: s.startDate,
      endDate: s.endDate,
      dates: [],
    }));
    const evaluated = await this.evaluator.evaluateSegments(tx, plan.userId, drafts, {
      submittedAt: plan.submittedAt,
      allowPastDates: true,
      excludeIds: segments.map((s) => s.id),
      held,
    });
    return [
      ...new Set(
        evaluated
          .flatMap((e) => e.evaluation.issues)
          .filter((i) => i.severity === 'error' && REVALIDATED.has(i.code))
          .map((i) => i.message),
      ),
    ];
  }

  /** One working day before the deadline: approvers are reminded in-app (once, by dedupe key). */
  async remind(planId: string, now: Date = new Date()): Promise<boolean> {
    if (
      !this.settings.get('plannedLeaveReminderEnabled') ||
      !this.settings.get('plannedLeaveAutoApproveEnabled')
    ) {
      return false;
    }
    const plan = await this.prisma.leavePlan.findUnique({ where: { id: planId } });
    if (
      !plan ||
      plan.status !== 'PENDING' ||
      !plan.autoApproveAt ||
      plan.autoApproveSkippedReason ||
      plan.autoApproveAt <= now
    ) {
      return false;
    }
    const event = new PlanAutoApprovalReminderEvent(planId, plan.userId, null);
    await this.prisma.$transaction((tx) => this.events.recordInTx(tx, event));
    this.events.publish(event);
    return true;
  }

  /** Safety net (every 10 min): PENDING plans past their deadline that the timer missed. */
  async sweep(now: Date = new Date()): Promise<number> {
    if (!this.settings.get('plannedLeaveAutoApproveEnabled')) return 0;
    const due = await this.prisma.leavePlan.findMany({
      where: { status: 'PENDING', autoApproveAt: { lte: now }, autoApproveSkippedReason: null },
      orderBy: { autoApproveAt: 'asc' },
      select: { id: true },
      take: 200,
    });
    let handled = 0;
    for (const { id } of due) {
      try {
        const outcome = await this.autoApprove(id, now);
        if (outcome.status === 'approved' || outcome.status === 'skipped') handled += 1;
      } catch (error) {
        this.logger.error(`Sweeper: plan ${id} failed: ${(error as Error).message}`);
      }
    }
    if (handled > 0) this.logger.log(`Sweeper handled ${handled} overdue plan(s)`);
    return handled;
  }
}
