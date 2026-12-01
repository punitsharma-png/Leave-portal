import { DomainEvent } from './domain.event';
import { EVENTS } from './event-names';

abstract class RequestEvent extends DomainEvent {
  constructor(
    readonly requestId: string,
    requesterId: string,
    actorId: string | null,
    occurredAt?: Date,
  ) {
    super(requesterId, actorId, occurredAt);
  }
}

export class RequestSubmittedEvent extends RequestEvent {
  readonly name = EVENTS.REQUEST_SUBMITTED;
}

export class RequestApprovedEvent extends RequestEvent {
  readonly name = EVENTS.REQUEST_APPROVED;
}

export class RequestRejectedEvent extends RequestEvent {
  readonly name = EVENTS.REQUEST_REJECTED;
}

export class RequestCancelledEvent extends RequestEvent {
  readonly name = EVENTS.REQUEST_CANCELLED;
}

export type AnyRequestEvent =
  RequestSubmittedEvent | RequestApprovedEvent | RequestRejectedEvent | RequestCancelledEvent;
