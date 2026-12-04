import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import type { Notification } from '@prisma/client';
import type { Queue } from 'bullmq';
import { QUEUE_ADD_TIMEOUT_MS, withTimeout } from '../common/async';
import { pushConfig } from '../config/push.config';
import { queueConfig } from '../config/queue.config';
import { toNotificationView } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { JOB_IDS, JOBS, QUEUES } from '../queue/queue.constants';
import type { ChannelSwitch } from '../settings/settings.defaults';
import { SettingsService } from '../settings/settings.service';
import { buildPushPayload, isPushServiceEndpoint } from './push-payload';
import { PUSH_SENDER, type PushSender, type PushSendOptions } from './push-sender';

export interface PushJobData {
  notificationId: string;
}

export interface PushSendSummary {
  sent: number;
  /** subscriptions the push service reported as gone (deleted) */
  removed: number;
  skipped?: string;
}

export interface SubscriptionInput {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** A phone that is off for a day still gets the message when it comes back; older is noise. */
export const PUSH_TTL_SECONDS = 24 * 60 * 60;
/** Inline sending (Vercel): this many notifications at a time. */
const INLINE_BATCH = 10;

/**
 * Web Push: phone / desktop notifications while the app is closed. Every in-app notification
 * passes through `deliver` right after it is published live (NotificationStreamService), so push
 * follows exactly the same recipients and rules as the bell. Never throws to its caller.
 */
@Injectable()
export class PushService {
  private readonly logger = new Logger(PushService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    @Inject(pushConfig.KEY) private readonly config: ConfigType<typeof pushConfig>,
    @Inject(PUSH_SENDER) private readonly sender: PushSender,
    @InjectQueue(QUEUES.PUSH) private readonly queue: Queue<PushJobData>,
    @Optional()
    @Inject(queueConfig.KEY)
    private readonly queueSettings?: ConfigType<typeof queueConfig>,
  ) {}

  /** For the browser's subscribe call; null when push is not set up. */
  get publicKey(): string | null {
    return this.config.enabled ? this.config.publicKey : null;
  }

  /** Saves this device for the user. A device used by someone else before moves to this user. */
  async subscribe(
    userId: string,
    input: SubscriptionInput,
    userAgent: string | null,
  ): Promise<void> {
    if (!this.config.enabled) {
      throw new ServiceUnavailableException('Push notifications are not set up on this server');
    }
    if (!isPushServiceEndpoint(input.endpoint)) {
      throw new BadRequestException('This is not a browser push service address');
    }
    const data = { userId, p256dh: input.p256dh, auth: input.auth, userAgent };
    await this.prisma.pushSubscription.upsert({
      where: { endpoint: input.endpoint },
      create: { ...data, endpoint: input.endpoint },
      update: data,
    });
  }

  /** Removes this device, only if it is the caller's own. */
  async unsubscribe(userId: string, endpoint: string): Promise<void> {
    await this.prisma.pushSubscription.deleteMany({ where: { userId, endpoint } });
  }

  /** After commit: queue one push per row (or send inline on Vercel). Never throws. */
  async deliver(rows: readonly Notification[]): Promise<void> {
    if (!this.config.enabled || rows.length === 0) return;
    try {
      const wanted = rows.filter((r) => this.pushOn(r.type));
      if (wanted.length === 0) return;
      // Only people with at least one device: a company-wide announcement adds no empty jobs.
      const recipients = [...new Set(wanted.map((r) => r.recipientId))];
      const withDevice = new Set(
        (
          await this.prisma.pushSubscription.findMany({
            where: { userId: { in: recipients } },
            select: { userId: true },
            distinct: ['userId'],
          })
        ).map((s) => s.userId),
      );
      const ids = wanted.filter((r) => withDevice.has(r.recipientId)).map((r) => r.id);
      if (ids.length === 0) return;

      if (this.inline()) {
        await this.sendInline(ids);
        return;
      }
      try {
        await withTimeout(
          this.queue.addBulk(
            ids.map((id) => ({
              name: JOBS.PUSH_SEND,
              data: { notificationId: id },
              opts: { jobId: JOB_IDS.push(id) },
            })),
          ),
          QUEUE_ADD_TIMEOUT_MS,
        );
      } catch (error) {
        this.logger.warn(`Push queue unavailable (${(error as Error).message}); sending inline`);
        await this.sendInline(ids);
      }
    } catch (error) {
      this.logger.error(`Push delivery failed: ${(error as Error).message}`);
    }
  }

  /**
   * Sends one notification to every device of its recipient. Deletes devices the push service
   * reports as gone. Throws (so the queue retries) only when every device failed in a way a retry
   * could fix; a partial success is not retried, so nobody gets it twice.
   */
  async send(notificationId: string): Promise<PushSendSummary> {
    const skip = (skipped: string): PushSendSummary => ({ sent: 0, removed: 0, skipped });
    if (!this.config.enabled) return skip('push is off');
    const n = await this.prisma.notification.findUnique({
      where: { id: notificationId },
      include: { recipient: { select: { isActive: true, pushSubscriptions: true } } },
    });
    if (!n) return skip('notification deleted');
    if (!n.recipient.isActive) return skip('recipient inactive');
    if (n.isRead) return skip('already read in the app');
    if (!this.pushOn(n.type)) return skip('push is off for this event');
    const devices = n.recipient.pushSubscriptions;
    if (devices.length === 0) return skip('no devices');

    const unread = await this.prisma.notification.count({
      where: { recipientId: n.recipientId, isRead: false },
    });
    const payload = JSON.stringify(buildPushPayload(n, unread));
    const options: PushSendOptions = {
      ttlSeconds: PUSH_TTL_SECONDS,
      urgency: toNotificationView(n).kind === 'announcement' ? 'normal' : 'high',
    };
    const results = await Promise.all(
      devices.map(async (d) => ({
        id: d.id,
        result: await this.sender.send(
          { endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } },
          payload,
          options,
        ),
      })),
    );

    const okIds = results.filter((r) => r.result.ok).map((r) => r.id);
    const goneIds = results.filter((r) => !r.result.ok && r.result.gone).map((r) => r.id);
    if (goneIds.length > 0) {
      await this.prisma.pushSubscription.deleteMany({ where: { id: { in: goneIds } } });
    }
    if (okIds.length > 0) {
      await this.prisma.pushSubscription.updateMany({
        where: { id: { in: okIds } },
        data: { lastSuccessAt: new Date() },
      });
    }
    const retryable = results.flatMap((r) =>
      !r.result.ok && r.result.retryable ? [r.result.error] : [],
    );
    if (okIds.length === 0 && retryable.length > 0) {
      throw new Error(`Push to ${retryable.length} device(s) failed: ${retryable[0]}`);
    }
    return { sent: okIds.length, removed: goneIds.length };
  }

  /** Event types without a channel switch (system notices) are always pushed. */
  private pushOn(type: string): boolean {
    const channels = this.settings.get('notificationChannels') as Record<
      string,
      ChannelSwitch | undefined
    >;
    return channels[type]?.push ?? true;
  }

  /** On Vercel no worker runs: send in the request, like email and announcements. */
  private inline(): boolean {
    return process.env.VERCEL === '1' && !!this.queueSettings && !this.queueSettings.runWorkers;
  }

  private async sendInline(ids: string[]): Promise<void> {
    for (let i = 0; i < ids.length; i += INLINE_BATCH) {
      await Promise.all(
        ids.slice(i, i + INLINE_BATCH).map((id) =>
          this.send(id).catch((error: unknown) => {
            this.logger.warn(`Push ${id} failed: ${(error as Error).message}`);
          }),
        ),
      );
    }
  }
}
