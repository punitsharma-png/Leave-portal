import { Injectable, Logger, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { CHANNELS } from '../queue/queue.constants';
import { RedisService } from '../queue/redis.service';
import { SettingsService } from './settings.service';

/** Safety net for a missed message (Redis restart) and for changes made inside other transactions. */
const RELOAD_EVERY_MS = 60_000;

/**
 * SettingsService caches the Setting table per process. When the API and a separate worker
 * process both run, a change saved in one must reach the other: after every committed change this
 * process publishes on `settings:changed`, and every other process reloads its cache.
 */
@Injectable()
export class SettingsSyncService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(SettingsSyncService.name);
  private readonly instanceId = randomUUID();
  private unsubscribe: (() => Promise<void>) | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly settings: SettingsService,
    private readonly redis: RedisService,
  ) {}

  onModuleInit(): void {
    this.settings.onChange(() => {
      // Not awaited: saving a setting never waits for Redis.
      void this.redis.publish(CHANNELS.settingsChanged, this.instanceId);
      return Promise.resolve();
    });
    this.unsubscribe = this.redis.subscribe(CHANNELS.settingsChanged, (sender) => {
      if (sender === this.instanceId) return;
      this.reload('changed in another process');
    });
    this.timer = setInterval(() => this.reload(null), RELOAD_EVERY_MS);
    this.timer.unref();
  }

  private reload(reason: string | null): void {
    this.settings.reload().then(
      () => reason && this.logger.log(`Settings reloaded (${reason})`),
      (error: unknown) => this.logger.warn(`Settings reload failed: ${(error as Error).message}`),
    );
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.unsubscribe?.();
  }
}
