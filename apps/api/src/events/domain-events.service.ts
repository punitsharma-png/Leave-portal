import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { Db } from '../audit/audit.service';
import type { DomainEvent } from './domain.event';

/**
 * Writes the durable side effects of an event inside the emitting transaction (the in-app
 * notifications for its direct recipients), so they commit or roll back with the change itself.
 * Implemented by the notifications module, which registers itself at startup; features never
 * import it.
 */
export interface TransactionalEventRecorder {
  record(tx: Db, event: DomainEvent): Promise<void>;
}

/**
 * The only way features publish domain events. Usage, always in this order:
 *
 *   const event = new RequestApprovedEvent(id, requesterId, actor.id);
 *   await prisma.$transaction(async (tx) => {
 *     ...state change...
 *     await events.recordInTx(tx, event);   // direct recipients, same transaction
 *   });
 *   events.publish(event);                   // after commit: fan-out, email, live updates
 *
 * A rolled-back change therefore never announces anything. Listeners are registered with
 * `{ async: true }`: publishing never waits for them and a listener failure is logged, never
 * thrown back to the user's request.
 */
@Injectable()
export class DomainEventsService {
  private readonly logger = new Logger(DomainEventsService.name);
  private recorder: TransactionalEventRecorder | null = null;

  constructor(private readonly emitter: EventEmitter2) {}

  useRecorder(recorder: TransactionalEventRecorder): void {
    this.recorder = recorder;
  }

  /** Inside the transaction. A failure here rolls the change back (the rows are part of it). */
  async recordInTx(tx: Db, event: DomainEvent): Promise<void> {
    await this.recorder?.record(tx, event);
  }

  /** After commit. Never throws. */
  publish(event: DomainEvent): void {
    try {
      this.emitter.emit(event.name, event);
    } catch (error) {
      this.logger.error(`Publishing ${event.name} failed: ${(error as Error).message}`);
    }
  }
}
