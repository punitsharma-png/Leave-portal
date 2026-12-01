import { DomainEvent } from './domain.event';
import { EVENTS } from './event-names';

abstract class PlanEvent extends DomainEvent {
  constructor(
    readonly planId: string,
    requesterId: string,
    actorId: string | null,
    occurredAt?: Date,
  ) {
    super(requesterId, actorId, occurredAt);
  }
}

export class PlanSubmittedEvent extends PlanEvent {
  readonly name = EVENTS.PLAN_SUBMITTED;
}

export class PlanApprovedEvent extends PlanEvent {
  readonly name = EVENTS.PLAN_APPROVED;
}

export class PlanAutoApprovedEvent extends PlanEvent {
  readonly name = EVENTS.PLAN_AUTO_APPROVED;
}

export class PlanRejectedEvent extends PlanEvent {
  readonly name = EVENTS.PLAN_REJECTED;
}

export class PlanCancelledEvent extends PlanEvent {
  readonly name = EVENTS.PLAN_CANCELLED;
}

export class PlanAutoApprovalReminderEvent extends PlanEvent {
  readonly name = EVENTS.PLAN_AUTO_APPROVAL_REMINDER;
}

export class PlanAutoApprovalSkippedEvent extends PlanEvent {
  readonly name = EVENTS.PLAN_AUTO_APPROVAL_SKIPPED;

  constructor(
    planId: string,
    requesterId: string,
    readonly reason: string,
    occurredAt?: Date,
  ) {
    super(planId, requesterId, null, occurredAt);
  }
}

export type AnyPlanEvent =
  | PlanSubmittedEvent
  | PlanApprovedEvent
  | PlanAutoApprovedEvent
  | PlanRejectedEvent
  | PlanCancelledEvent
  | PlanAutoApprovalReminderEvent
  | PlanAutoApprovalSkippedEvent;
