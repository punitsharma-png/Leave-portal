import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { withTimeout } from '../common/async';
import { queueConfig } from '../config/queue.config';
import { RedisService } from '../queue/redis.service';

interface LocalWindow {
  count: number;
  resetAt: number;
}

/** Redis must answer within this, or the in-memory counter decides (the request never waits). */
const REDIS_TIMEOUT_MS = 500;

/**
 * A fixed-window counter for limits that must NOT answer 429 (the password-reset request always
 * gets the same generic reply, so an attacker learns nothing from being limited). Counts live in
 * Redis, so they hold across API instances and restarts; if Redis is down the same counting is
 * done in memory, so the limit never silently disappears.
 */
@Injectable()
export class RateGate {
  private readonly logger = new Logger(RateGate.name);
  private readonly local = new Map<string, LocalWindow>();

  constructor(
    private readonly redis: RedisService,
    @Inject(queueConfig.KEY) private readonly queue: ConfigType<typeof queueConfig>,
  ) {}

  private redisKey(key: string): string {
    return `${this.queue.prefix}:gate:${key}`;
  }

  /** Counts one attempt for `key`; true while the attempts in the window stay within `limit`. */
  async allow(key: string, limit: number, windowSeconds: number): Promise<boolean> {
    try {
      const full = this.redisKey(key);
      const count = await withTimeout(this.redis.client.incr(full), REDIS_TIMEOUT_MS);
      if (count === 1)
        await withTimeout(this.redis.client.expire(full, windowSeconds), REDIS_TIMEOUT_MS);
      return count <= limit;
    } catch (error) {
      this.logger.warn(
        `Redis unavailable for rate limiting, counting in memory: ${(error as Error).message}`,
      );
      return this.allowLocally(key, limit, windowSeconds);
    }
  }

  private allowLocally(key: string, limit: number, windowSeconds: number): boolean {
    const now = Date.now();
    const current = this.local.get(key);
    const window =
      current && current.resetAt > now
        ? current
        : { count: 0, resetAt: now + windowSeconds * 1000 };
    window.count += 1;
    this.local.set(key, window);
    if (this.local.size > 10_000) {
      for (const [k, w] of this.local) if (w.resetAt <= now) this.local.delete(k);
    }
    return window.count <= limit;
  }

  /** Forgets every counter (tests only). */
  async clear(): Promise<void> {
    this.local.clear();
    try {
      const pattern = this.redisKey('*');
      const keys = await withTimeout(this.redis.client.keys(pattern), REDIS_TIMEOUT_MS * 4);
      if (keys.length > 0) await this.redis.client.del(...keys);
    } catch {
      /* nothing stored */
    }
  }
}
