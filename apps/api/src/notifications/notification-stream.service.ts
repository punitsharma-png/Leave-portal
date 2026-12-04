import { Injectable, type MessageEvent } from '@nestjs/common';
import type { Notification } from '@prisma/client';
import { Observable } from 'rxjs';
import { CHANNELS } from '../queue/queue.constants';
import { PushService } from '../push/push.service';
import { RedisService } from '../queue/redis.service';
import { type NotificationView, toNotificationView } from './notifications.service';

export const HEARTBEAT_MS = 25_000;

/** What travels over Redis and the SSE stream: the same shape as a list item. */
export type LiveNotification = NotificationView;

export const STREAM_EVENTS = {
  READY: 'ready',
  NOTIFICATION: 'notification',
  HEARTBEAT: 'heartbeat',
  /** the access token expired: the client refreshes its session and reconnects */
  SESSION_EXPIRED: 'session-expired',
} as const;

function isLive(value: unknown): value is LiveNotification {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === 'string' &&
    typeof v.type === 'string' &&
    typeof v.title === 'string' &&
    typeof v.message === 'string' &&
    (typeof v.link === 'string' || v.link === null) &&
    (v.kind === 'direct' || v.kind === 'announcement') &&
    typeof v.isRead === 'boolean' &&
    typeof v.createdAt === 'string'
  );
}

export function toLive(n: Notification): LiveNotification {
  return toNotificationView(n);
}

/**
 * Live delivery. After commit, `publish` sends each new row to Redis channel
 * `notif:user:<recipientId>`; every API instance forwards the messages of the users connected to
 * it to their SSE streams. Several tabs of one user share one Redis subscription.
 * The same rows then go to Web Push, for the users' phones while the app is closed.
 */
@Injectable()
export class NotificationStreamService {
  constructor(
    private readonly redis: RedisService,
    private readonly push: PushService,
  ) {}

  async publish(rows: Notification[]): Promise<void> {
    try {
      await Promise.all(
        rows.map((n) =>
          this.redis.publish(CHANNELS.userNotifications(n.recipientId), JSON.stringify(toLive(n))),
        ),
      );
    } finally {
      // Even when Redis is down: a phone needs no open tab. Never throws.
      await this.push.deliver(rows);
    }
  }

  /**
   * The SSE stream for one user: `ready` first, then each notification, a heartbeat every 25 s,
   * and `session-expired` (then the stream ends) when the access token runs out. Unsubscribing
   * (the client disconnects) releases the Redis subscription and the timers.
   */
  stream(userId: string, expiresAt: Date | null, now: Date = new Date()): Observable<MessageEvent> {
    return new Observable<MessageEvent>((subscriber) => {
      const unsubscribe = this.redis.subscribe(CHANNELS.userNotifications(userId), (raw) => {
        let parsed: unknown;
        try {
          parsed = JSON.parse(raw);
        } catch {
          return;
        }
        if (isLive(parsed)) subscriber.next({ type: STREAM_EVENTS.NOTIFICATION, data: parsed });
      });
      subscriber.next({ type: STREAM_EVENTS.READY, data: { heartbeatMs: HEARTBEAT_MS } });

      const heartbeat = setInterval(() => {
        subscriber.next({ type: STREAM_EVENTS.HEARTBEAT, data: { at: new Date().toISOString() } });
      }, HEARTBEAT_MS);
      const expiry =
        expiresAt === null
          ? null
          : setTimeout(
              () => {
                subscriber.next({ type: STREAM_EVENTS.SESSION_EXPIRED, data: {} });
                subscriber.complete();
              },
              Math.max(0, expiresAt.getTime() - now.getTime()),
            );

      return () => {
        clearInterval(heartbeat);
        if (expiry) clearTimeout(expiry);
        void unsubscribe();
      };
    });
  }
}
