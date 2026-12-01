import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { HalfDaySession, RequestType } from '@prisma/client';
import { ApprovalRoutingService } from '../approvals/approval-routing.service';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { addWorkingDaysAt, parseIsoDate, toIsoDate, type WorkingDayRules } from '../common/dates';
import { DomainEventsService } from '../events/domain-events.service';
import { PlanSubmittedEvent } from '../events/plan.event';
import { PrismaService } from '../prisma/prisma.service';
import { RequestsService } from '../requests/requests.service';
import { SettingsService } from '../settings/settings.service';
import type { PlanDraftDto } from './dto/leave-plan.dto';
import {
  type BalanceAfter,
  type PlanEvaluation,
  PlanEvaluator,
  type PlanIssueView,
  type WfhMonthPlan,
} from './plan-evaluator.service';
import { PlanScheduler } from './plan-scheduler.service';
import type { PlanDayRow } from './plan-segments';
import { PLAN_INCLUDE, type PlanTotals, planTotals, type PlanView, toPlanView } from './plan-view';

export interface PreviewSegment {
  type: RequestType;
  leaveType: { id: number; name: string } | null;
  startDate: string;
  endDate: string;
  isHalfDay: boolean;
  halfDaySession: HalfDaySession | null;
  totalDays: number;
  overBalance: boolean;
  exceedsWfhLimit: boolean;
}

export interface PlanPreview {
  days: PlanDayRow[];
  segments: PreviewSegment[];
  totals: PlanTotals;
  balances: BalanceAfter[];
  wfhByMonth: WfhMonthPlan[];
  issues: PlanIssueView[];
  canSubmit: boolean;
  /** the moment it would be approved automatically if submitted now (null when that is off) */
  autoApproveAt: string | null;
  autoApproveWorkingDays: number;
}

export interface MyPlanView extends PlanView {
  canCancel: boolean;
}

@Injectable()
export class LeavePlansService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly requests: RequestsService,
    private readonly evaluator: PlanEvaluator,
    private readonly scheduler: PlanScheduler,
    private readonly routing: ApprovalRoutingService,
    private readonly audit: AuditService,
    private readonly events: DomainEventsService,
    private readonly settings: SettingsService,
  ) {}

  private assertEnabled(): void {
    if (!this.settings.get('plannedLeaveEnabled')) {
      throw new ForbiddenException('Planned leave is turned off');
    }
  }

  private input(dto: PlanDraftDto) {
    const parse = (value: string, field: string): Date => {
      try {
        return parseIsoDate(value);
      } catch {
        throw new BadRequestException(`${field} "${value}" is not a valid date`);
      }
    };
    return {
      startDate: parse(dto.startDate, 'startDate'),
      endDate: parse(dto.endDate, 'endDate'),
      days: dto.days.map((d) => ({
        date: d.date,
        action: d.action,
        leaveTypeId: d.leaveTypeId ?? null,
        halfDay: d.halfDay ?? null,
      })),
    };
  }

  /** When a plan submitted at `at` is approved automatically, and when approvers are reminded. */
  deadlines(
    at: Date,
    rules: WorkingDayRules,
  ): { autoApproveAt: Date | null; remindAt: Date | null } {
    if (!this.settings.get('plannedLeaveAutoApproveEnabled'))
      return { autoApproveAt: null, remindAt: null };
    const n = this.settings.get('plannedLeaveAutoApproveWorkingDays');
    const tz = this.settings.get('companyTimezone');
    return {
      autoApproveAt: addWorkingDaysAt(at, n, rules, tz),
      remindAt:
        n > 1 && this.settings.get('plannedLeaveReminderEnabled')
          ? addWorkingDaysAt(at, n - 1, rules, tz)
          : null,
    };
  }

  private toPreview(ev: PlanEvaluation, autoApproveAt: Date | null): PlanPreview {
    const segments: PreviewSegment[] = ev.segments.map((s) => ({
      type: s.segment.type,
      leaveType: s.leaveType ? { id: s.leaveType.id, name: s.leaveType.name } : null,
      startDate: toIsoDate(s.segment.startDate),
      endDate: toIsoDate(s.segment.endDate),
      isHalfDay: s.segment.isHalfDay,
      halfDaySession: s.segment.halfDaySession,
      totalDays: s.evaluation.totalDays,
      overBalance: s.evaluation.overBalance,
      exceedsWfhLimit: s.evaluation.exceedsWfhLimit,
    }));
    return {
      days: ev.build.rows,
      segments,
      totals: planTotals(segments),
      balances: ev.balances,
      wfhByMonth: ev.wfhByMonth,
      issues: ev.issues,
      canSubmit: ev.canSubmit,
      autoApproveAt: autoApproveAt ? autoApproveAt.toISOString() : null,
      autoApproveWorkingDays: this.settings.get('plannedLeaveAutoApproveWorkingDays'),
    };
  }

  async preview(actor: AuthUser, dto: PlanDraftDto): Promise<PlanPreview> {
    this.assertEnabled();
    const now = new Date();
    const ev = await this.evaluator.evaluateDraft(this.prisma, actor.id, this.input(dto), now);
    return this.toPreview(ev, this.deadlines(now, ev.rules).autoApproveAt);
  }

  /** The plan and all its segments in ONE transaction: any failure leaves nothing behind. */
  async create(actor: AuthUser, dto: PlanDraftDto): Promise<PlanView> {
    this.assertEnabled();
    const input = this.input(dto);
    const submittedAt = new Date();
    const { planId, event, deadlines } = await this.prisma.$transaction(async (tx) => {
      await this.requests.lockEmployee(tx, actor.id);
      const ev = await this.evaluator.evaluateDraft(tx, actor.id, input, submittedAt);
      const errors = ev.issues.filter((i) => i.severity === 'error');
      if (errors.length > 0) {
        throw new UnprocessableEntityException({
          message: errors[0]?.message ?? 'This plan cannot be submitted',
          details: errors.map((e) => e.message),
        });
      }
      const deadlines = this.deadlines(submittedAt, ev.rules);
      const plan = await tx.leavePlan.create({
        data: {
          userId: actor.id,
          reason: dto.reason ?? null,
          startDate: input.startDate,
          endDate: input.endDate,
          submittedAt,
          autoApproveAt: deadlines.autoApproveAt,
        },
      });
      for (const [index, s] of ev.segments.entries()) {
        await this.requests.createInTx(tx, {
          userId: actor.id,
          draft: {
            type: s.segment.type,
            leaveTypeId: s.segment.leaveTypeId,
            startDate: s.segment.startDate,
            endDate: s.segment.endDate,
            isHalfDay: s.segment.isHalfDay,
            halfDaySession: s.segment.halfDaySession,
          },
          evaluation: s.evaluation,
          reason: dto.reason ?? null,
          planId: plan.id,
          // Increasing times keep the WFH order stable (each segment counts the ones before it).
          createdAt: new Date(submittedAt.getTime() + index),
        });
      }
      const totals = this.toPreview(ev, deadlines.autoApproveAt).totals;
      await this.audit.log(
        {
          actorId: actor.id,
          action: 'plan.submitted',
          entityType: 'LeavePlan',
          entityId: plan.id,
          metadata: {
            startDate: dto.startDate,
            endDate: dto.endDate,
            segments: ev.segments.length,
            totalDays: totals.totalDays,
            wfhDays: totals.wfhDays,
            autoApproveAt: deadlines.autoApproveAt?.toISOString() ?? null,
          },
        },
        tx,
      );
      const event = new PlanSubmittedEvent(plan.id, actor.id, actor.id);
      await this.events.recordInTx(tx, event);
      return { planId: plan.id, event, deadlines };
    });
    void this.scheduler.schedule(planId, deadlines.autoApproveAt, deadlines.remindAt);
    this.events.publish(event);
    return this.view(planId);
  }

  private async view(id: string): Promise<PlanView> {
    return toPlanView(
      await this.prisma.leavePlan.findUniqueOrThrow({ where: { id }, include: PLAN_INCLUDE }),
    );
  }

  async mine(actor: AuthUser): Promise<MyPlanView[]> {
    const plans = await this.prisma.leavePlan.findMany({
      where: { userId: actor.id },
      include: PLAN_INCLUDE,
      orderBy: [{ startDate: 'desc' }, { submittedAt: 'desc' }],
      take: 100,
    });
    return plans.map((p) => ({ ...toPlanView(p), canCancel: p.status === 'PENDING' }));
  }

  /** The owner, or someone who may decide it; anyone else gets a 404 (no existence leak). */
  async get(actor: AuthUser, id: string): Promise<PlanView> {
    const plan = await this.prisma.leavePlan.findUnique({ where: { id }, include: PLAN_INCLUDE });
    if (!plan) throw new NotFoundException('Plan not found');
    if (plan.userId !== actor.id) {
      const allowed =
        actor.permissions.includes('approvals.manage') &&
        (await this.routing.check(actor, await this.routing.requester(plan.userId))).allowed;
      if (!allowed) throw new NotFoundException('Plan not found');
    }
    return toPlanView(plan);
  }
}
