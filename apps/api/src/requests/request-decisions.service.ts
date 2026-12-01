import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type Request, type RequestStatus } from '@prisma/client';
import { ApprovalRoutingService } from '../approvals/approval-routing.service';
import { AuditService, type Db } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { BalanceLedgerService } from '../balances/balance-ledger.service';
import { HolidayCalendarService } from '../holidays/holiday-calendar.service';
import { DomainEventsService } from '../events/domain-events.service';
import {
  RequestApprovedEvent,
  RequestCancelledEvent,
  RequestRejectedEvent,
} from '../events/request.event';
import { PrismaService } from '../prisma/prisma.service';
import { storedDaysByYear } from './request-days';
import { REQUEST_INCLUDE, type RequestView, toRequestView } from './request-view';
import { assertNotPlanSegment } from './plan-segment.guard';
import { monthsTouched, WfhLimitService } from './wfh-limit.service';

export type Decision = 'approve' | 'reject' | 'reverse';

const TRANSITIONS: Record<Decision, { from: RequestStatus; to: RequestStatus; action: string }> = {
  approve: { from: 'PENDING', to: 'APPROVED', action: 'request.approved' },
  reject: { from: 'PENDING', to: 'REJECTED', action: 'request.rejected' },
  reverse: { from: 'APPROVED', to: 'CANCELLED', action: 'request.reversed' },
};

/** A reversal (cancelling an approved request) is announced as request.cancelled. */
const EVENT_FOR = {
  approve: RequestApprovedEvent,
  reject: RequestRejectedEvent,
  reverse: RequestCancelledEvent,
} as const satisfies Record<Decision, unknown>;

/**
 * Approve / reject / reverse. Each decision runs in one transaction that first locks the request
 * row (SELECT ... FOR UPDATE) and re-checks its status, so a request can never be decided twice,
 * even when two approvers click at the same moment.
 */
@Injectable()
export class RequestDecisionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly routing: ApprovalRoutingService,
    private readonly ledger: BalanceLedgerService,
    private readonly calendar: HolidayCalendarService,
    private readonly audit: AuditService,
    private readonly events: DomainEventsService,
    private readonly wfhLimit: WfhLimitService,
  ) {}

  approve(actor: AuthUser, id: string, comment: string | null): Promise<RequestView> {
    return this.decide('approve', actor, id, comment);
  }

  reject(actor: AuthUser, id: string, comment: string): Promise<RequestView> {
    return this.decide('reject', actor, id, comment);
  }

  /** Cancels an APPROVED request and refunds the used balance. */
  reverse(actor: AuthUser, id: string, comment: string): Promise<RequestView> {
    return this.decide('reverse', actor, id, comment);
  }

  private async decide(
    decision: Decision,
    actor: AuthUser,
    id: string,
    comment: string | null,
  ): Promise<RequestView> {
    const t = TRANSITIONS[decision];
    const { event, view } = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM "Request" WHERE id = ${id} FOR UPDATE`);
      const request = await tx.request.findUnique({ where: { id } });
      if (!request) throw new NotFoundException('Request not found');
      assertNotPlanSegment(request);
      if (request.status !== t.from) {
        throw new ConflictException(
          decision === 'reverse'
            ? `Only approved requests can be reversed (this one is ${request.status.toLowerCase()})`
            : `This request was already ${request.status.toLowerCase()}`,
        );
      }

      const check = await this.routing.check(
        actor,
        await this.routing.requester(request.userId, tx),
        tx,
      );
      if (!check.allowed) throw new ForbiddenException(check.reason);

      await this.transitionInTx(tx, request, decision, {
        approverId: actor.id,
        comment,
      });
      await this.audit.log(
        {
          actorId: actor.id,
          action: t.action,
          entityType: 'Request',
          entityId: id,
          metadata: {
            comment,
            requesterId: request.userId,
            totalDays: Number(request.totalDays),
            ...(check.selfApproval
              ? { selfApproval: true, note: 'self-approved, no other approver' }
              : {}),
          },
        },
        tx,
      );
      const event = new EVENT_FOR[decision](id, request.userId, actor.id);
      await this.events.recordInTx(tx, event);
      return { event, view: await this.view(id, tx) };
    });

    this.events.publish(event);
    return view;
  }

  /**
   * The state change of one decision, inside the caller's transaction (which must already hold
   * the request's row lock and have checked its status): status, balance ledger, WFH flags of
   * later requests and the Approval row. Audit and events are the caller's (a plan audits once).
   */
  async transitionInTx(
    tx: Db,
    request: Request,
    decision: Decision,
    options: {
      approverId: string | null;
      comment: string | null;
      planId?: string | null;
      isAutomatic?: boolean;
    },
  ): Promise<void> {
    const t = TRANSITIONS[decision];
    await tx.request.update({ where: { id: request.id }, data: { status: t.to } });

    if (request.type === 'LEAVE' && request.leaveTypeId !== null) {
      const rules = await this.calendar.rulesFor(request.startDate, request.endDate, tx);
      const byYear = storedDaysByYear({ ...request, totalDays: Number(request.totalDays) }, rules);
      const move = (field: 'pending' | 'used', sign: 1 | -1) =>
        this.ledger.apply(tx, {
          userId: request.userId,
          leaveTypeId: request.leaveTypeId as number,
          byYear,
          field,
          sign,
        });
      if (decision === 'approve') {
        await move('pending', -1); // pending -> used (past dates count as used immediately)
        await move('used', 1);
      } else if (decision === 'reject') {
        await move('pending', -1);
      } else {
        await move('used', -1); // refund
      }
    }

    // A WFH that stops being active frees its days: recheck later WFH in those months.
    if (request.type === 'WFH' && decision !== 'approve') {
      await this.wfhLimit.recompute(tx, request.userId, monthsTouched(request));
    }

    await tx.approval.create({
      data: {
        requestId: request.id,
        approverId: options.approverId,
        status: t.to,
        comments: options.comment,
        planId: options.planId ?? null,
        isAutomatic: options.isAutomatic ?? false,
      },
    });
  }

  private async view(id: string, db: Db): Promise<RequestView> {
    const r = await db.request.findUniqueOrThrow({ where: { id }, include: REQUEST_INCLUDE });
    const names = new Map<string, string>();
    if (r.onBehalfById) {
      const u = await db.user.findUnique({ where: { id: r.onBehalfById }, select: { name: true } });
      if (u) names.set(r.onBehalfById, u.name);
    }
    return toRequestView(r, names);
  }
}
