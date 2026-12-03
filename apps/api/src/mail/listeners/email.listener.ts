import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { ApprovalRoutingService } from '../../approvals/approval-routing.service';
import {
  CompOffApprovedEvent,
  CompOffRejectedEvent,
  CompOffSubmittedEvent,
} from '../../events/comp-off.event';
import { EVENTS, type EventName } from '../../events/event-names';
import {
  PlanApprovedEvent,
  PlanAutoApprovedEvent,
  PlanRejectedEvent,
  PlanSubmittedEvent,
} from '../../events/plan.event';
import {
  RequestApprovedEvent,
  RequestRejectedEvent,
  RequestSubmittedEvent,
} from '../../events/request.event';
import { SettingsService } from '../../settings/settings.service';
import { deciderLabel, EmailFactsService } from '../email-facts.service';
import { MailService } from '../mail.service';

const ASYNC = { async: true, promisify: true, suppressErrors: false } as const;

/**
 * Personal emails for request events (after commit). Every handler catches and logs: an email
 * problem never affects the action that caused it. Respects notificationChannels[event].email.
 *
 *  - request.submitted -> one email to the eligible approvers (their staff address), Reply-To the employee
 *  - request.approved  -> the requester, from "<Approver> (HR) via LeaveApp", Reply-To the approver
 *  - request.rejected  -> the requester, with the comment
 * (Announcements to everyone are the notifications module's fan-out job.)
 */
@Injectable()
export class EmailListener {
  private readonly logger = new Logger(EmailListener.name);

  constructor(
    private readonly mail: MailService,
    private readonly facts: EmailFactsService,
    private readonly routing: ApprovalRoutingService,
    private readonly settings: SettingsService,
  ) {}

  private enabled(event: EventName): boolean {
    return this.settings.get('notificationChannels')[event].email;
  }

  private async guard(
    event: EventName,
    entityId: string,
    work: () => Promise<void>,
  ): Promise<void> {
    if (!this.enabled(event)) return;
    try {
      await work();
    } catch (error) {
      this.logger.error(`Email for ${event} ${entityId} failed: ${(error as Error).message}`);
    }
  }

  @OnEvent(EVENTS.REQUEST_SUBMITTED, ASYNC)
  onRequestSubmitted(event: RequestSubmittedEvent): Promise<void> {
    return this.guard(event.name, event.requestId, async () => {
      const loaded = await this.facts.request(event.requestId);
      if (!loaded) return;
      const requester = await this.routing.requester(event.requesterId);
      const approvers = await this.facts.people(await this.routing.eligibleApproverIds(requester));
      await this.mail.enqueue({
        template: 'request-submitted',
        data: { request: loaded.summary },
        to: approvers.map((a) => a.email),
        replyTo: loaded.requester.email,
        ...this.mail.identity(loaded.requester),
        requestId: event.requestId,
      });
    });
  }

  @OnEvent(EVENTS.REQUEST_APPROVED, ASYNC)
  onRequestApproved(event: RequestApprovedEvent): Promise<void> {
    return this.decided(event, 'request-approved');
  }

  @OnEvent(EVENTS.REQUEST_REJECTED, ASYNC)
  onRequestRejected(event: RequestRejectedEvent): Promise<void> {
    return this.decided(event, 'request-rejected');
  }

  private decided(
    event: RequestApprovedEvent | RequestRejectedEvent,
    template: 'request-approved' | 'request-rejected',
  ): Promise<void> {
    return this.guard(event.name, event.requestId, async () => {
      const loaded = await this.facts.request(event.requestId);
      if (!loaded) return;
      const { decider: latest, comment } = await this.facts.latestDecision(event.requestId);
      const decider = latest ?? (await this.facts.decider(event.actorId));
      if (!decider) return;
      await this.mail.enqueue({
        template,
        data: {
          request: loaded.summary,
          decider: { name: decider.name, roleName: decider.roleName },
          comment,
        },
        to: [loaded.requester.email],
        replyTo: decider.email,
        ...this.mail.identity(decider, deciderLabel(decider)),
        requestId: event.requestId,
      });
    });
  }

  /** To the people who decide it (never the employee), Reply-To the employee. */
  @OnEvent(EVENTS.COMPOFF_SUBMITTED, ASYNC)
  onCompOffSubmitted(event: CompOffSubmittedEvent): Promise<void> {
    return this.guard(event.name, event.compOffId, async () => {
      const loaded = await this.facts.compOff(event.compOffId);
      if (!loaded) return;
      const requester = await this.routing.requester(event.requesterId);
      const ids = await this.routing.eligibleApproverIds(requester, undefined, {
        includeManager: false,
      });
      const approvers = await this.facts.people(ids);
      await this.mail.enqueue({
        template: 'compoff-submitted',
        data: loaded.data,
        to: approvers.map((a) => a.email),
        replyTo: loaded.requester.email,
        ...this.mail.identity(loaded.requester),
      });
    });
  }

  @OnEvent(EVENTS.COMPOFF_APPROVED, ASYNC)
  onCompOffApproved(event: CompOffApprovedEvent): Promise<void> {
    return this.compOffDecided(event, 'compoff-approved');
  }

  @OnEvent(EVENTS.COMPOFF_REJECTED, ASYNC)
  onCompOffRejected(event: CompOffRejectedEvent): Promise<void> {
    return this.compOffDecided(event, 'compoff-rejected');
  }

  /** To the employee, From "<Approver> (HR) via LeaveApp", Reply-To the approver. */
  private compOffDecided(
    event: CompOffApprovedEvent | CompOffRejectedEvent,
    template: 'compoff-approved' | 'compoff-rejected',
  ): Promise<void> {
    return this.guard(event.name, event.compOffId, async () => {
      const loaded = await this.facts.compOffDecision(event.compOffId);
      // Nobody is mailed about their own action (a sole Admin deciding their own claim).
      if (!loaded || loaded.decider.id === loaded.requester.id) return;
      await this.mail.enqueue({
        template,
        data: loaded.data,
        to: [loaded.requester.email],
        replyTo: loaded.decider.email,
        ...this.mail.identity(loaded.decider, deciderLabel(loaded.decider)),
      });
    });
  }

  // ------------------------------------------------------------ planned leave

  private async approverEmails(requesterId: string): Promise<string[]> {
    const requester = await this.routing.requester(requesterId);
    const people = await this.facts.people(await this.routing.eligibleApproverIds(requester));
    return people.map((p) => p.email);
  }

  /** To the approvers, Reply-To the employee. */
  @OnEvent(EVENTS.PLAN_SUBMITTED, ASYNC)
  onPlanSubmitted(event: PlanSubmittedEvent): Promise<void> {
    return this.guard(event.name, event.planId, async () => {
      const plan = await this.facts.plan(event.planId);
      if (!plan) return;
      await this.mail.enqueue({
        template: 'plan-submitted',
        data: { plan: plan.summary },
        to: await this.approverEmails(event.requesterId),
        replyTo: plan.requester.email,
        ...this.mail.identity(plan.requester),
        planId: event.planId,
      });
    });
  }

  /** To the requester, From "LeaveApp", Reply-To the approver. */
  @OnEvent(EVENTS.PLAN_APPROVED, ASYNC)
  onPlanApproved(event: PlanApprovedEvent): Promise<void> {
    return this.guard(event.name, event.planId, async () => {
      const plan = await this.facts.plan(event.planId);
      if (!plan) return;
      const decider = await this.facts.decider(event.actorId);
      await this.mail.enqueue({
        template: 'plan-approved',
        data: {
          plan: plan.summary,
          decider: decider ? { name: decider.name, roleName: decider.roleName } : null,
          comment: plan.decisionNote,
          forApprovers: false,
        },
        to: [plan.requester.email],
        replyTo: decider?.email ?? null,
        ...(decider ? this.mail.identity(decider, deciderLabel(decider)) : {}),
        planId: event.planId,
      });
    });
  }

  /** To the requester, plus an FYI copy to the approvers. Nobody to reply to. */
  @OnEvent(EVENTS.PLAN_AUTO_APPROVED, ASYNC)
  onPlanAutoApproved(event: PlanAutoApprovedEvent): Promise<void> {
    return this.guard(event.name, event.planId, async () => {
      const plan = await this.facts.plan(event.planId);
      if (!plan) return;
      const base = { plan: plan.summary, decider: null, comment: null };
      await this.mail.enqueue({
        template: 'plan-approved',
        data: { ...base, forApprovers: false },
        to: [plan.requester.email],
        planId: event.planId,
      });
      await this.mail.enqueue({
        template: 'plan-approved',
        data: { ...base, forApprovers: true },
        to: await this.approverEmails(event.requesterId),
        planId: event.planId,
      });
    });
  }

  /** To the requester with the comment, from "<Approver> (HR) via LeaveApp". */
  @OnEvent(EVENTS.PLAN_REJECTED, ASYNC)
  onPlanRejected(event: PlanRejectedEvent): Promise<void> {
    return this.guard(event.name, event.planId, async () => {
      const plan = await this.facts.plan(event.planId);
      const decider = await this.facts.decider(event.actorId);
      if (!plan || !decider) return;
      await this.mail.enqueue({
        template: 'plan-rejected',
        data: {
          plan: plan.summary,
          decider: { name: decider.name, roleName: decider.roleName },
          comment: plan.decisionNote ?? '',
        },
        to: [plan.requester.email],
        replyTo: decider.email,
        ...this.mail.identity(decider, deciderLabel(decider)),
        planId: event.planId,
      });
    });
  }
}
