import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import Redis, { type RedisOptions } from 'ioredis';
import { redisConfig } from '../config/redis.config';

type MessageHandler = (message: string) => void;

/**
 * The app's own Redis connections (BullMQ manages its own):
 *  - `client` for commands and the health check;
 *  - one lazily created subscriber connection for pub/sub (a subscribed connection cannot run
 *    other commands), shared by every channel handler in this process.
 */
@Injectable()
export class RedisService implements OnApplicationShutdown {
  private readonly logger = new Logger(RedisService.name);
  readonly client: Redis;
  private subscriber: Redis | null = null;
  private readonly handlers = new Map<string, Set<MessageHandler>>();

  constructor(@Inject(redisConfig.KEY) private readonly config: ConfigType<typeof redisConfig>) {
    // Commands fail at once while Redis is down (no offline queue), so a publish or health check
    // never holds up a user's request.
    this.client = this.connect('client', { enableOfflineQueue: false, maxRetriesPerRequest: 1 });
  }

  private connect(label: string, extra: RedisOptions): Redis {
    const redis = new Redis({
      ...this.config.options,
      ...extra,
      retryStrategy: (times) => Math.min(times * 500, 5_000),
    });
    let reported = false;
    redis.on('error', (error: Error) => {
      // ioredis retries on its own; log once per outage, not on every retry.
      if (!reported) this.logger.warn(`Redis (${label}) unavailable: ${error.message}`);
      reported = true;
    });
    redis.on('ready', () => {
      if (reported) this.logger.log(`Redis (${label}) reconnected`);
      reported = false;
    });
    return redis;
  }

  async ping(timeoutMs = 1_000): Promise<boolean> {
    try {
      const reply = await Promise.race([
        this.client.ping(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('timeout')), timeoutMs).unref(),
        ),
      ]);
      return reply === 'PONG';
    } catch {
      return false;
    }
  }

  /** Publishes after the fact; a failure is logged, never thrown (callers already committed). */
  async publish(channel: string, message: string): Promise<boolean> {
    try {
      await this.client.publish(channel, message);
      return true;
    } catch (error) {
      this.logger.warn(`Redis publish to ${channel} failed: ${(error as Error).message}`);
      return false;
    }
  }

  /**
   * Subscribes `handler` to `channel` and returns the unsubscribe function. Never waits for Redis:
   * while it is down the SUBSCRIBE is queued and sent on (re)connect.
   */
  subscribe(channel: string, handler: MessageHandler): () => Promise<void> {
    const sub = this.ensureSubscriber();
    let set = this.handlers.get(channel);
    if (!set) {
      set = new Set();
      this.handlers.set(channel, set);
      sub.subscribe(channel).catch((error: unknown) => {
        this.logger.warn(`Redis subscribe ${channel} failed: ${(error as Error).message}`);
      });
    }
    set.add(handler);
    return async () => {
      const current = this.handlers.get(channel);
      if (!current) return;
      current.delete(handler);
      if (current.size === 0) {
        this.handlers.delete(channel);
        // While disconnected there is nothing to unsubscribe from; and since `handlers` no longer
        // lists the channel, ioredis' re-subscribe on reconnect is harmless (messages are ignored).
        if (sub.status !== 'ready') return;
        try {
          await sub.unsubscribe(channel);
        } catch (error) {
          this.logger.warn(`Redis unsubscribe ${channel} failed: ${(error as Error).message}`);
        }
      }
    };
  }

  /** Number of channels this process is subscribed to (used by tests and diagnostics). */
  subscribedChannelCount(): number {
    return this.handlers.size;
  }

  private ensureSubscriber(): Redis {
    if (this.subscriber) return this.subscriber;
    // Keeps SUBSCRIBE commands queued until connected; ioredis re-subscribes after a reconnect.
    const sub = this.connect('subscriber', { maxRetriesPerRequest: null });
    sub.on('message', (channel: string, message: string) => {
      for (const handler of this.handlers.get(channel) ?? []) {
        try {
          handler(message);
        } catch (error) {
          this.logger.warn(`Handler for ${channel} failed: ${(error as Error).message}`);
        }
      }
    });
    this.subscriber = sub;
    return sub;
  }

  async onApplicationShutdown(): Promise<void> {
    this.handlers.clear();
    await Promise.allSettled(
      [this.client, this.subscriber].map(async (r) => {
        if (!r) return;
        // QUIT waits for a connection; when Redis is down, just drop the socket.
        if (r.status !== 'ready') return r.disconnect();
        try {
          await r.quit();
        } catch {
          r.disconnect();
        }
      }),
    );
  }
}
