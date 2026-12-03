import { DomainEvent } from './domain.event';
import { EVENTS } from './event-names';

/** A comp-off claim was submitted. `requesterId` is the employee who worked the extra day. */
export class CompOffSubmittedEvent extends DomainEvent {
  readonly name = EVENTS.COMPOFF_SUBMITTED;

  constructor(
    readonly compOffId: string,
    requesterId: string,
    actorId: string | null,
    occurredAt?: Date,
  ) {
    super(requesterId, actorId, occurredAt);
  }
}

/** An approver approved the claim (the days are already credited). `actorId` is the approver. */
export class CompOffApprovedEvent extends DomainEvent {
  readonly name = EVENTS.COMPOFF_APPROVED;

  constructor(
    readonly compOffId: string,
    requesterId: string,
    actorId: string | null,
    occurredAt?: Date,
  ) {
    super(requesterId, actorId, occurredAt);
  }
}

/** An approver rejected the claim. `actorId` is the approver. */
export class CompOffRejectedEvent extends DomainEvent {
  readonly name = EVENTS.COMPOFF_REJECTED;

  constructor(
    readonly compOffId: string,
    requesterId: string,
    actorId: string | null,
    occurredAt?: Date,
  ) {
    super(requesterId, actorId, occurredAt);
  }
}
