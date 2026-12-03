import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { DomainEvent } from '../../events/domain.event';
import { EVENT_NAMES } from '../../events/event-names';
import { NotificationStreamService } from '../notification-stream.service';
import { NotificationsService } from '../notifications.service';

/** Every event payload carries the id of its request or its plan. */
interface EntityRef {
  requestId?: unknown;
  planId?: unknown;
  compOffId?: unknown;
}

/**
 * After commit: pushes the direct-recipient rows an event created (in its transaction) to the
 * recipients' open SSE streams. Best effort: a client that misses it refetches on reconnect.
 */
@Injectable()
export class LiveDeliveryListener implements OnModuleInit {
  private readonly logger = new Logger(LiveDeliveryListener.name);

  constructor(
    private readonly emitter: EventEmitter2,
    private readonly notifications: NotificationsService,
    private readonly stream: NotificationStreamService,
  ) {}

  onModuleInit(): void {
    for (const name of EVENT_NAMES) {
      this.emitter.on(name, (event: DomainEvent) => this.deliver(event), { async: true });
    }
  }

  async deliver(event: DomainEvent): Promise<void> {
    try {
      const ref = event as DomainEvent & EntityRef;
      const rows = await this.notifications.directForEvent(event.name, {
        requestId: typeof ref.requestId === 'string' ? ref.requestId : undefined,
        planId: typeof ref.planId === 'string' ? ref.planId : undefined,
        entityId: typeof ref.compOffId === 'string' ? ref.compOffId : undefined,
      });
      await this.stream.publish(rows);
    } catch (error) {
      this.logger.warn(`Live delivery of ${event.name} failed: ${(error as Error).message}`);
    }
  }
}
