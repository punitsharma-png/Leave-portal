import { InjectQueue, Processor } from '@nestjs/bullmq';
import { Inject, type OnModuleInit } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import type { Job, Queue } from 'bullmq';
import { queueConfig } from '../config/queue.config';
import { AttendanceService } from '../attendance/attendance.service';
import { EmailLogService } from '../mail/email-log.service';
import { MailService } from '../mail/mail.service';
import { NotificationsService } from '../notifications/notifications.service';
import { GatedWorkerHost } from '../queue/gated-worker.host';
import { JOBS, QUEUES, SCHEDULES } from '../queue/queue.constants';
import { upsertSchedule } from '../queue/schedulers';
import { SettingsService } from '../settings/settings.service';

export interface PurgeResult {
  notifications: number;
  emailLogs: number;
  attendanceLocations: number;
}

/** EmailLog rows are kept this long. */
export const EMAIL_LOG_RETENTION_DAYS = 90;

/**
 * Housekeeping on the `maintenance` queue. Every job is idempotent (deleting what is already
 * gone is a no-op), so a retry or a second run is harmless.
 */
@Processor(QUEUES.MAINTENANCE, { autorun: false })
export class MaintenanceProcessor extends GatedWorkerHost implements OnModuleInit {
  constructor(
    @Inject(queueConfig.KEY) queueSettings: ConfigType<typeof queueConfig>,
    @InjectQueue(QUEUES.MAINTENANCE) private readonly queue: Queue,
    private readonly notifications: NotificationsService,
    private readonly mail: MailService,
    private readonly emailLogs: EmailLogService,
    private readonly attendance: AttendanceService,
    private readonly settings: SettingsService,
  ) {
    super(queueSettings);
  }

  onModuleInit(): void {
    if (!this.runsWorkers) return;
    this.schedulePurge();
    upsertSchedule(
      this.queue,
      JOBS.REQUEUE_STUCK_EMAILS,
      { every: SCHEDULES.REQUEUE_STUCK_EMAILS_MS },
      this.logger,
    );
    // The purge runs at night in the company time zone; follow a change of that zone.
    this.settings.onChange(async (keys) => {
      if (keys.includes('companyTimezone')) this.schedulePurge();
      return Promise.resolve();
    });
  }

  private schedulePurge(): void {
    upsertSchedule(
      this.queue,
      JOBS.PURGE_OLD,
      { pattern: SCHEDULES.PURGE_OLD_CRON, tz: this.settings.get('companyTimezone') },
      this.logger,
    );
  }

  async process(job: Job): Promise<PurgeResult | { requeued: number } | null> {
    switch (job.name) {
      case JOBS.PURGE_OLD:
        return this.purge();
      case JOBS.REQUEUE_STUCK_EMAILS:
        return { requeued: await this.mail.requeueStuck() };
      default:
        this.logger.warn(`Unknown maintenance job "${job.name}"`);
        return null;
    }
  }

  async purge(now: Date = new Date()): Promise<PurgeResult> {
    const notifications = await this.notifications.purgeRead(
      this.settings.get('notificationRetentionDays'),
      now,
    );
    const emailLogs = await this.emailLogs.purge(EMAIL_LOG_RETENTION_DAYS, now);
    const attendanceLocations = await this.attendance.purgeOldLocations(
      this.settings.get('attendanceLocationRetentionDays'),
      now,
    );
    if (notifications + emailLogs + attendanceLocations > 0) {
      this.logger.log(
        `Purged ${notifications} read notification(s), ${emailLogs} email log row(s), ${attendanceLocations} attendance location(s)`,
      );
    }
    return { notifications, emailLogs, attendanceLocations };
  }
}
