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
