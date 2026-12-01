import { Processor } from '@nestjs/bullmq';
import { Inject } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { type Job, UnrecoverableError } from 'bullmq';
import { ApprovalRoutingService } from '../../approvals/approval-routing.service';
import { todayInTimezone, toIsoDate } from '../../common/dates';
import { queueConfig } from '../../config/queue.config';
import type { EventName } from '../../events/event-names';
import { EmailLogService } from '../../mail/email-log.service';
import { MailService } from '../../mail/mail.service';
import type { LeaveAnnouncementData } from '../../mail/templates';
import { PrismaService } from '../../prisma/prisma.service';
import { GatedWorkerHost } from '../../queue/gated-worker.host';
import { JOBS, QUEUES } from '../../queue/queue.constants';
import { SettingsService } from '../../settings/settings.service';
import { announcementAudience, batches } from '../announcement-audience';
import { announcementText, type RequestFacts } from '../notification-content';
import { NotificationStreamService } from '../notification-stream.service';
import { NotificationsService } from '../notifications.service';

export type AnnounceKind = 'request' | 'plan';

export interface AnnounceJobData {
  kind: AnnounceKind;
  entityId: string;
  /** request.approved, plan.approved or plan.auto_approved (dedupe key + channel switch) */
  event: EventName;
}

export interface AnnounceResult {
  skipped?: string;
  inApp: number;
  emailBatches: number;
}

/** The facts an announcement needs, for a request or a plan (never the reason). */
export interface AnnouncementSubject {
  requesterId: string;
  employeeName: string;
  requestId: string | null;
  planId: string | null;
  /** for the in-app text */
  facts: RequestFacts;
  email: Omit<LeaveAnnouncementData, 'showLeaveType'>;
}

/**
 * `notifications/announce`: company-wide fan-out after an approval. Runs outside the approval's
 * request, so a large company never slows a decision down. Idempotent: in-app rows carry dedupe
 * keys, and the email batches are recorded all at once and only if none exist yet.
 */
@Processor(QUEUES.NOTIFICATIONS, { autorun: false, concurrency: 2 })
export class AnnounceProcessor extends GatedWorkerHost {
  constructor(
    @Inject(queueConfig.KEY) queueSettings: ConfigType<typeof queueConfig>,
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly stream: NotificationStreamService,
    private readonly routing: ApprovalRoutingService,
    private readonly mail: MailService,
    private readonly emailLogs: EmailLogService,
    private readonly settings: SettingsService,
  ) {
    super(queueSettings);
  }

  async process(job: Job<AnnounceJobData>): Promise<AnnounceResult> {
    if (job.name !== JOBS.ANNOUNCE) throw new UnrecoverableError(`Unknown job "${job.name}"`);
    return this.announce(job.data);
  }

  async announce(data: AnnounceJobData): Promise<AnnounceResult> {
    const none = (skipped: string): AnnounceResult => ({ skipped, inApp: 0, emailBatches: 0 });
    if (!this.settings.get('announceToEveryone')) return none('announcements are off');
    const subject =
      data.kind === 'request'
        ? await this.requestSubject(data.entityId)
        : await this.planSubject(data.entityId);
    if (!subject) return none('no longer approved');

    const channels = this.settings.get('notificationChannels')[data.event];
    const showLeaveType = this.settings.get('announceShowLeaveType');
    const requester = await this.routing.requester(subject.requesterId);
    const users = await this.prisma.user.findMany({
      select: { id: true, email: true, isActive: true },
    });
    const audience = announcementAudience(users, requester.samePersonIds);
    const entityId = subject.requestId ?? subject.planId ?? data.entityId;

    let inApp = 0;
    if (channels.inApp && audience.userIds.length > 0) {
      const year = todayInTimezone(this.settings.get('companyTimezone')).getUTCFullYear();
      const text = announcementText(subject.facts, showLeaveType, year);
      const rows = await this.notifications.createMany(
        audience.userIds.map((recipientId) => ({
          ...text,
          type: data.event,
          recipientId,
          requestId: subject.requestId,
          planId: subject.planId,
          kind: 'announcement' as const,
          entityId,
        })),
      );
      inApp = rows.length;
      await this.stream.publish(rows);
    }

    let emailBatches = 0;
    const entity = subject.requestId
      ? { requestId: subject.requestId }
      : { planId: subject.planId ?? undefined };
    if (
      channels.email &&
      audience.emails.length > 0 &&
      !(await this.emailLogs.exists('leave-announcement', entity))
    ) {
      const size = this.settings.get('announcementBatchSize');
      const logs = await this.mail.enqueueBatch(
        batches(audience.emails, size).map((bcc) => ({
          template: 'leave-announcement' as const,
          data: { ...subject.email, showLeaveType },
          to: [this.mail.senderAddress],
          bcc,
          requestId: subject.requestId,
          planId: subject.planId,
        })),
      );
      emailBatches = logs.length;
    }
    return { inApp, emailBatches };
  }

  private async planSubject(planId: string): Promise<AnnouncementSubject | null> {
    const p = await this.prisma.leavePlan.findUnique({
      where: { id: planId },
      include: {
        user: { select: { name: true } },
        requests: {
          orderBy: { startDate: 'asc' },
          include: { leaveType: { select: { name: true } } },
        },
      },
    });
    if (!p || p.status !== 'APPROVED' || p.requests.length === 0) return null;
    const items = p.requests.map((r) => ({
      type: r.type,
      leaveTypeName: r.leaveType?.name ?? null,
      isHalfDay: r.isHalfDay,
      halfDaySession: r.halfDaySession,
      startDate: toIsoDate(r.startDate),
      endDate: toIsoDate(r.endDate),
    }));
    const allWfh = p.requests.every((r) => r.type === 'WFH');
    const leaveTypes = new Set(
      p.requests.filter((r) => r.type === 'LEAVE').map((r) => r.leaveType?.name ?? ''),
    );
    return {
      requesterId: p.userId,
      employeeName: p.user.name,
      requestId: null,
      planId: p.id,
      facts: {
        id: p.id,
        type: allWfh ? 'WFH' : 'LEAVE',
        // One leave type may be named (when allowed); a mix just says "on leave".
        leaveTypeName: leaveTypes.size === 1 ? [...leaveTypes][0] || null : null,
        isHalfDay: false,
        halfDaySession: null,
        startDate: p.startDate,
        endDate: p.endDate,
        totalDays: p.requests.reduce((sum, r) => sum + Number(r.totalDays), 0),
        employeeName: p.user.name,
      },
      email: {
        employeeName: p.user.name,
        startDate: toIsoDate(p.startDate),
        endDate: toIsoDate(p.endDate),
        items,
      },
    };
  }

  private async requestSubject(requestId: string): Promise<AnnouncementSubject | null> {
    const r = await this.prisma.request.findUnique({
      where: { id: requestId },
      include: { user: { select: { name: true } }, leaveType: { select: { name: true } } },
    });
    // A request reversed (or a plan segment) before the job ran is not announced on its own.
    if (!r || r.status !== 'APPROVED' || r.planId) return null;
    const item = {
      type: r.type,
      leaveTypeName: r.leaveType?.name ?? null,
      isHalfDay: r.isHalfDay,
      halfDaySession: r.halfDaySession,
      startDate: toIsoDate(r.startDate),
      endDate: toIsoDate(r.endDate),
    };
    return {
      requesterId: r.userId,
      employeeName: r.user.name,
      requestId: r.id,
      planId: null,
      facts: {
        id: r.id,
        type: r.type,
        leaveTypeName: item.leaveTypeName,
        isHalfDay: r.isHalfDay,
        halfDaySession: r.halfDaySession,
        startDate: r.startDate,
        endDate: r.endDate,
        totalDays: Number(r.totalDays),
        employeeName: r.user.name,
      },
      email: {
        employeeName: r.user.name,
        startDate: item.startDate,
        endDate: item.endDate,
        items: [item],
      },
    };
  }
}
