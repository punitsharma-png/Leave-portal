import type { EventName } from './event-names';

/**
 * Base payload: ids and the actor only, never full entities (listeners load what they need, so
 * a queued job always sees current data).
 */
export abstract class DomainEvent {
  abstract readonly name: EventName;
  readonly occurredAt: Date;

  protected constructor(
    readonly requesterId: string,
    /** who caused it; null for the system (auto-approval, reminders) */
    readonly actorId: string | null,
    occurredAt?: Date,
  ) {
    this.occurredAt = occurredAt ?? new Date();
  }
}
