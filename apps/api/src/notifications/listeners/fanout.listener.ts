import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { OnEvent } from '@nestjs/event-emitter';
import type { Queue } from 'bullmq';
import { QUEUE_ADD_TIMEOUT_MS, withTimeout } from '../../common/async';
import { queueConfig } from '../../config/queue.config';
import { EVENTS } from '../../events/event-names';
import { PlanApprovedEvent, PlanAutoApprovedEvent } from '../../events/plan.event';
import { RequestApprovedEvent } from '../../events/request.event';
import { JOB_IDS, JOBS, QUEUES } from '../../queue/queue.constants';
import { SettingsService } from '../../settings/settings.service';
import { type AnnounceJobData, AnnounceProcessor } from '../processors/announce.processor';

const ASYNC = { async: true, promisify: true, suppressErrors: false } as const;

/**
 * After an approval commits, queues the company-wide announcement (in-app + BCC email batches).
 * If Redis is unreachable it runs the same (idempotent) job inline in the background instead, so
 * an approval is never announced late by more than the outage, and never slowed down.
 */
@Injectable()
export class FanoutListener {
  private readonly logger = new Logger(FanoutListener.name);

  constructor(
    @InjectQueue(QUEUES.NOTIFICATIONS) private readonly queue: Queue<AnnounceJobData>,
    private readonly processor: AnnounceProcessor,
    private readonly settings: SettingsService,
    @Optional()
    @Inject(queueConfig.KEY)
    private readonly queueSettings?: ConfigType<typeof queueConfig>,
  ) {}

  @OnEvent(EVENTS.REQUEST_APPROVED, ASYNC)
  onRequestApproved(event: RequestApprovedEvent): Promise<void> {
    return this.announce({ kind: 'request', entityId: event.requestId, event: event.name });
  }

  @OnEvent(EVENTS.PLAN_APPROVED, ASYNC)
  onPlanApproved(event: PlanApprovedEvent): Promise<void> {
    return this.announce({ kind: 'plan', entityId: event.planId, event: event.name });
  }

  @OnEvent(EVENTS.PLAN_AUTO_APPROVED, ASYNC)
  onPlanAutoApproved(event: PlanAutoApprovedEvent): Promise<void> {
    return this.announce({ kind: 'plan', entityId: event.planId, event: event.name });
  }

  async announce(data: AnnounceJobData): Promise<void> {
    if (!this.settings.get('announceToEveryone')) return;
    const channels = this.settings.get('notificationChannels')[data.event];
    if (!channels.inApp && !channels.email) return;
    if (process.env.VERCEL === '1' && this.queueSettings && !this.queueSettings.runWorkers) {
      await this.announceInline(data);
      return;
    }
    try {
      await withTimeout(
        this.queue.add(JOBS.ANNOUNCE, data, { jobId: JOB_IDS.announce(data.kind, data.entityId) }),
        QUEUE_ADD_TIMEOUT_MS,
      );
    } catch (error) {
      this.logger.warn(
        `Queue unavailable (${(error as Error).message}); announcing ${data.kind} ${data.entityId} inline`,
      );
      await this.announceInline(data);
    }
  }

  private async announceInline(data: AnnounceJobData): Promise<void> {
    try {
      await this.processor.announce(data);
    } catch (inline) {
      this.logger.error(`Announcement for ${data.entityId} failed: ${(inline as Error).message}`);
    }
  }
}
