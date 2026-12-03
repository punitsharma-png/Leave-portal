import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ApprovalRoutingService } from '../approvals/approval-routing.service';
import type { Db } from '../audit/audit.service';
import { todayInTimezone } from '../common/dates';
import type { DomainEvent } from '../events/domain.event';
import {
  DomainEventsService,
  type TransactionalEventRecorder,
} from '../events/domain-events.service';
import {
  PlanApprovedEvent,
  PlanAutoApprovalReminderEvent,
  PlanAutoApprovalSkippedEvent,
  PlanAutoApprovedEvent,
  PlanCancelledEvent,
  PlanRejectedEvent,
  PlanSubmittedEvent,
} from '../events/plan.event';
import { fmtDateTime, fmtDays } from '../common/format';
import {
  CompOffApprovedEvent,
  CompOffRejectedEvent,
  CompOffSubmittedEvent,
} from '../events/comp-off.event';
import {
  RequestApprovedEvent,
  RequestCancelledEvent,
  RequestRejectedEvent,
  RequestSubmittedEvent,
} from '../events/request.event';
import { SettingsService } from '../settings/settings.service';
import {
  compOffApprovedText,
  compOffRejectedText,
  compOffSubmittedText,
  type NotificationText,
  type PlanFacts,
  planApprovedText,
  planAutoApprovedText,
  planCancelledText,
  planRejectedText,
  planReminderText,
  planReversedForRequesterText,
  planSkippedText,
  planSubmittedText,
  type RequestFacts,
  requestApprovedText,
  requestCancelledForApproversText,
  requestRejectedText,
  requestReversedForRequesterText,
  requestSubmittedText,
} from './notification-content';
import { type NotificationInput, NotificationsService } from './notifications.service';

/**
 * In-app notifications for an event's DIRECT recipients (the requester or the approvers), written
 * inside the transaction that made the change: they commit with it or not at all. Company-wide
 * announcements and email happen after commit (listeners + queues).
 */
@Injectable()
export class DirectRecipientsRecorder implements TransactionalEventRecorder, OnModuleInit {
  constructor(
    private readonly events: DomainEventsService,
    private readonly notifications: NotificationsService,
    private readonly routing: ApprovalRoutingService,
    private readonly settings: SettingsService,
  ) {}

  onModuleInit(): void {
    this.events.useRecorder(this);
  }

  async record(tx: Db, event: DomainEvent): Promise<void> {
    if (!this.settings.get('notificationChannels')[event.name].inApp) return;
    const inputs = await this.build(tx, event);
    // Nobody is notified about their own action.
    await this.notifications.createInTx(
      tx,
      inputs.filter((n) => n.recipientId !== event.actorId),
    );
  }

  private currentYear(): number {
    return todayInTimezone(this.settings.get('companyTimezone')).getUTCFullYear();
  }

  private async build(tx: Db, event: DomainEvent): Promise<NotificationInput[]> {
    if (event instanceof CompOffSubmittedEvent) return this.buildCompOff(tx, event);
    if (event instanceof CompOffApprovedEvent || event instanceof CompOffRejectedEvent) {
      return this.buildCompOffDecision(tx, event);
    }
    if (event instanceof RequestSubmittedEvent) {
      const facts = await this.requestFacts(tx, event.requestId);
      return this.toApprovers(tx, event, facts, requestSubmittedText(facts, this.currentYear()));
    }
    if (event instanceof RequestApprovedEvent) {
      const facts = await this.requestFacts(tx, event.requestId);
      const approver = await this.userName(tx, event.actorId);
      return [
        this.toUser(
          event.requesterId,
          facts,
          requestApprovedText(facts, approver, this.currentYear()),
        ),
      ];
    }
    if (event instanceof RequestRejectedEvent) {
      const facts = await this.requestFacts(tx, event.requestId);
      const approver = (await this.userName(tx, event.actorId)) ?? 'an approver';
      const comment = await this.latestComment(tx, event.requestId);
      return [
        this.toUser(
          event.requesterId,
          facts,
          requestRejectedText(facts, approver, comment, this.currentYear()),
        ),
      ];
    }
    if (event instanceof RequestCancelledEvent) {
      const facts = await this.requestFacts(tx, event.requestId);
      const byRequester = event.actorId === event.requesterId;
      const actorName = (await this.userName(tx, event.actorId)) ?? 'An approver';
      const year = this.currentYear();
      const rows = await this.toApprovers(
        tx,
        event,
        facts,
        requestCancelledForApproversText(facts, actorName, byRequester, year),
      );
      if (!byRequester) {
        // An approver reversed an approved request: the employee must hear about it too.
        const comment = await this.latestComment(tx, event.requestId);
        rows.push(
          this.toUser(
            event.requesterId,
            facts,
            requestReversedForRequesterText(facts, actorName, comment, year),
          ),
        );
      }
      return rows;
    }
    return this.buildPlan(tx, event);
  }

  /**
   * Everyone who may decide the claim (active HR and Admin, or whoever the routing names; an HR
   * person's own claim goes to Admin only) but never the employee or their linked account.
   * The employee's manager is not told unless the routing lists their role.
   */
  private async buildCompOff(tx: Db, event: CompOffSubmittedEvent): Promise<NotificationInput[]> {
    const grant = await tx.compOffGrant.findUnique({
      where: { id: event.compOffId },
      select: { id: true, workDate: true, user: { select: { name: true } } },
    });
    if (!grant) return [];
    const requester = await this.routing.requester(event.requesterId, tx);
    const text = compOffSubmittedText(
      grant.user.name,
      grant.workDate,
      this.currentYear(),
      grant.id,
    );
    const ids = await this.routing.eligibleApproverIds(requester, tx, { includeManager: false });
    return [...new Set(ids)]
      .filter((id) => !requester.samePersonIds.includes(id))
      .map((recipientId) => ({ ...text, recipientId, entityId: grant.id }));
  }

  /** The employee who made the claim hears the decision (and who made it). */
  private async buildCompOffDecision(
    tx: Db,
    event: CompOffApprovedEvent | CompOffRejectedEvent,
  ): Promise<NotificationInput[]> {
    const grant = await tx.compOffGrant.findUnique({
      where: { id: event.compOffId },
      select: { id: true, workDate: true, days: true, decisionNote: true },
    });
    if (!grant) return [];
    const approver = await this.userName(tx, event.actorId);
    const year = this.currentYear();
    const text =
      event instanceof CompOffApprovedEvent
        ? compOffApprovedText(approver, grant.workDate, Number(grant.days), year)
        : compOffRejectedText(approver ?? 'an approver', grant.workDate, grant.decisionNote, year);
    return [{ ...text, recipientId: event.requesterId, entityId: grant.id }];
  }

  private async buildPlan(tx: Db, event: DomainEvent): Promise<NotificationInput[]> {
    const planId = (event as DomainEvent & { planId?: unknown }).planId;
    if (typeof planId !== 'string') return [];
    const facts = await this.planFacts(tx, planId);
    const year = this.currentYear();
    const approvers = async (text: NotificationText) =>
      (await this.approverIds(tx, event.requesterId)).map((id) => this.toPlanUser(id, facts, text));
    const requester = (text: NotificationText) => [this.toPlanUser(event.requesterId, facts, text)];
    const workingDays = this.settings.get('plannedLeaveAutoApproveWorkingDays');

    if (event instanceof PlanSubmittedEvent) return approvers(planSubmittedText(facts, year));
    if (event instanceof PlanApprovedEvent) {
      return requester(planApprovedText(facts, await this.userName(tx, event.actorId), year));
    }
    if (event instanceof PlanAutoApprovedEvent) {
      return [
        ...requester(planAutoApprovedText(facts, workingDays, false, year)),
        ...(await approvers(planAutoApprovedText(facts, workingDays, true, year))),
      ];
    }
    if (event instanceof PlanRejectedEvent) {
      const name = (await this.userName(tx, event.actorId)) ?? 'an approver';
      const plan = await tx.leavePlan.findUnique({
        where: { id: planId },
        select: { decisionNote: true },
      });
      return requester(planRejectedText(facts, name, plan?.decisionNote ?? null, year));
    }
    if (event instanceof PlanCancelledEvent) {
      const byRequester = event.actorId === event.requesterId;
      const actorName = (await this.userName(tx, event.actorId)) ?? 'An approver';
      const rows = await approvers(planCancelledText(facts, actorName, byRequester, year));
      if (!byRequester) {
        const plan = await tx.leavePlan.findUnique({
          where: { id: planId },
          select: { decisionNote: true },
        });
        rows.push(
          ...requester(
            planReversedForRequesterText(facts, actorName, plan?.decisionNote ?? null, year),
          ),
        );
      }
      return rows;
    }
    if (event instanceof PlanAutoApprovalReminderEvent) {
      const when = facts.autoApproveAt
        ? fmtDateTime(facts.autoApproveAt, this.settings.get('companyTimezone'))
        : 'soon';
      return approvers(planReminderText(facts, when, year));
    }
    if (event instanceof PlanAutoApprovalSkippedEvent) {
      const text = planSkippedText(facts, event.reason, year);
      const admins = await tx.user.findMany({
        where: { isActive: true, role: { permissions: { has: 'settings.manage' } } },
        select: { id: true },
      });
      const ids = new Set([
        ...(await this.approverIds(tx, event.requesterId)),
        ...admins.map((a) => a.id),
      ]);
      const requesterIds = (await this.routing.requester(event.requesterId, tx)).samePersonIds;
      return [...ids]
        .filter((id) => !requesterIds.includes(id))
        .map((id) => this.toPlanUser(id, facts, text));
    }
    return [];
  }

  private async approverIds(tx: Db, requesterId: string): Promise<string[]> {
    return this.routing.eligibleApproverIds(await this.routing.requester(requesterId, tx), tx);
  }

  private toPlanUser(
    recipientId: string,
    facts: PlanFacts,
    text: NotificationText,
  ): NotificationInput {
    return { ...text, recipientId, planId: facts.id, entityId: facts.id };
  }

  private async planFacts(tx: Db, planId: string): Promise<PlanFacts> {
    const p = await tx.leavePlan.findUniqueOrThrow({
      where: { id: planId },
      include: {
        user: { select: { name: true } },
        requests: {
          select: { type: true, totalDays: true, leaveType: { select: { name: true } } },
        },
      },
    });
    const totals = new Map<string, number>();
    for (const r of p.requests) {
      const label = r.type === 'WFH' ? 'WFH' : `${r.leaveType?.name ?? ''} leave`.trim();
      totals.set(label, (totals.get(label) ?? 0) + Number(r.totalDays));
    }
    return {
      id: p.id,
      employeeName: p.user.name,
      startDate: p.startDate,
      endDate: p.endDate,
      totals: [...totals.entries()].map(([label, days]) => `${label} ${fmtDays(days)}`).join(', '),
      autoApproveAt: p.autoApproveAt,
    };
  }

  private async toApprovers(
    tx: Db,
    event: DomainEvent,
    facts: RequestFacts,
    text: NotificationText,
  ): Promise<NotificationInput[]> {
    const requester = await this.routing.requester(event.requesterId, tx);
    const approverIds = await this.routing.eligibleApproverIds(requester, tx);
    return approverIds.map((id) => this.toUser(id, facts, text));
  }

  private toUser(
    recipientId: string,
    facts: RequestFacts,
    text: NotificationText,
  ): NotificationInput {
    return { ...text, recipientId, requestId: facts.id, entityId: facts.id };
  }

  private async requestFacts(tx: Db, requestId: string): Promise<RequestFacts> {
    const r = await tx.request.findUniqueOrThrow({
      where: { id: requestId },
      include: { user: { select: { name: true } }, leaveType: { select: { name: true } } },
    });
    return {
      id: r.id,
      type: r.type,
      leaveTypeName: r.leaveType?.name ?? null,
      isHalfDay: r.isHalfDay,
      halfDaySession: r.halfDaySession,
      startDate: r.startDate,
      endDate: r.endDate,
      totalDays: Number(r.totalDays),
      employeeName: r.user.name,
    };
  }

  private async userName(tx: Db, id: string | null): Promise<string | null> {
    if (!id) return null;
    const u = await tx.user.findUnique({ where: { id }, select: { name: true } });
    return u?.name ?? null;
  }

  private async latestComment(tx: Db, requestId: string): Promise<string | null> {
    const a = await tx.approval.findFirst({
      where: { requestId },
      orderBy: { actedAt: 'desc' },
      select: { comments: true },
    });
    return a?.comments ?? null;
  }
}
