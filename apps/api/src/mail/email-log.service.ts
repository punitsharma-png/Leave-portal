import { Injectable, NotFoundException } from '@nestjs/common';
import { type EmailLog, type EmailStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { TemplateDataMap, TemplateName } from './templates';

/** What a retry needs to re-render and resend exactly the same email. */
export interface StoredPayload<K extends TemplateName = TemplateName> {
  data: TemplateDataMap[K];
  /** shown when the email is sent by the shared sender ("Karan Patel via LeaveApp") */
  replyTo: string | null;
  fromName: string;
  /** the person's own mailbox to send as (when enabled and in the allowed domain) */
  sendAs?: SendAs | null;
}

export interface SendAs {
  address: string;
  /** display name, e.g. "Priya Sharma (HR)" */
  name: string;
}

/** True once the stored data was wiped (see redactPayload). */
export function isRedacted(payload: unknown): boolean {
  return typeof payload === 'object' && payload !== null && 'redacted' in payload;
}

export interface EmailLogView {
  id: string;
  template: string;
  subject: string;
  status: EmailStatus;
  recipients: number;
  to: string[];
  attempts: number;
  lastError: string | null;
  providerMessageId: string | null;
  requestId: string | null;
  planId: string | null;
  queuedAt: string;
  sentAt: string | null;
}

export interface EmailLogQuery {
  status?: EmailStatus;
  template?: string;
  from?: Date;
  to?: Date;
  cursor?: string;
  limit?: number;
}

export function toEmailLogView(log: EmailLog): EmailLogView {
  return {
    id: log.id,
    template: log.template,
    subject: log.subject,
    status: log.status,
    recipients: log.toAddresses.length + log.bccAddresses.length,
    to: log.toAddresses,
    attempts: log.attempts,
    lastError: log.lastError,
    providerMessageId: log.providerMessageId,
    requestId: log.requestId,
    planId: log.planId,
    queuedAt: log.queuedAt.toISOString(),
    sentAt: log.sentAt ? log.sentAt.toISOString() : null,
  };
}

/** The EmailLog lifecycle: QUEUED -> SENDING -> SENT, or FAILED (retry puts it back to QUEUED). */
@Injectable()
export class EmailLogService {
  constructor(private readonly prisma: PrismaService) {}

  create(input: {
    template: TemplateName;
    to: string[];
    bcc: string[];
    subject: string;
    payload: StoredPayload;
    requestId?: string | null;
    planId?: string | null;
  }): Promise<EmailLog> {
    return this.prisma.emailLog.create({
      data: {
        template: input.template,
        toAddresses: input.to,
        bccAddresses: input.bcc,
        subject: input.subject,
        payload: input.payload as unknown as Prisma.InputJsonObject,
        requestId: input.requestId ?? null,
        planId: input.planId ?? null,
      },
    });
  }

  /** Several rows in one transaction (all or none). */
  createMany(inputs: Parameters<EmailLogService['create']>[0][]): Promise<EmailLog[]> {
    return this.prisma.$transaction(
      inputs.map((input) =>
        this.prisma.emailLog.create({
          data: {
            template: input.template,
            toAddresses: input.to,
            bccAddresses: input.bcc,
            subject: input.subject,
            payload: input.payload as unknown as Prisma.InputJsonObject,
            requestId: input.requestId ?? null,
            planId: input.planId ?? null,
          },
        }),
      ),
    );
  }

  /** Whether emails of this template were already recorded for a request or plan. */
  async exists(
    template: TemplateName,
    entity: { requestId?: string; planId?: string },
  ): Promise<boolean> {
    const n = await this.prisma.emailLog.count({
      where: {
        template,
        ...(entity.requestId ? { requestId: entity.requestId } : { planId: entity.planId }),
      },
    });
    return n > 0;
  }

  find(id: string): Promise<EmailLog | null> {
    return this.prisma.emailLog.findUnique({ where: { id } });
  }

  /**
   * QUEUED/FAILED -> SENDING, counting the attempt. Returns null when the email is already SENT
   * (or gone): the caller must not send it again.
   */
  async claim(id: string): Promise<EmailLog | null> {
    const { count } = await this.prisma.emailLog.updateMany({
      where: { id, status: { not: 'SENT' } },
      data: { status: 'SENDING', attempts: { increment: 1 } },
    });
    return count === 0 ? null : this.find(id);
  }

  markSent(id: string, providerMessageId: string): Promise<EmailLog> {
    return this.prisma.emailLog.update({
      where: { id },
      data: { status: 'SENT', providerMessageId, sentAt: new Date(), lastError: null },
    });
  }

  /** `final`: no more retries (FAILED); otherwise it stays retryable (QUEUED). */
  markError(id: string, error: string, final: boolean): Promise<EmailLog> {
    return this.prisma.emailLog.update({
      where: { id },
      data: { status: final ? 'FAILED' : 'QUEUED', lastError: error },
    });
  }

  /**
   * Wipes the stored template data of an email that held a secret (the reset link). The row keeps
   * its recipients, subject, status and times for the log; it just can no longer be re-rendered.
   */
  async redactPayload(id: string): Promise<void> {
    await this.prisma.emailLog.update({ where: { id }, data: { payload: { redacted: true } } });
  }

  /** FAILED -> QUEUED for a manual retry. */
  async requeue(id: string): Promise<EmailLog> {
    const log = await this.find(id);
    if (!log) throw new NotFoundException('Email not found');
    return this.prisma.emailLog.update({ where: { id }, data: { status: 'QUEUED' } });
  }

  /** Waiting longer than `minutes` (QUEUED, or SENDING left behind by a crashed worker). */
  stuck(minutes: number, now: Date = new Date()): Promise<EmailLog[]> {
    const before = new Date(now.getTime() - minutes * 60_000);
    return this.prisma.emailLog.findMany({
      where: {
        OR: [
          { status: 'QUEUED', queuedAt: { lt: before } },
          { status: 'SENDING', queuedAt: { lt: new Date(before.getTime() - 10 * 60_000) } },
        ],
      },
      orderBy: { queuedAt: 'asc' },
      take: 500,
    });
  }

  failuresSince(since: Date): Promise<number> {
    return this.prisma.emailLog.count({ where: { status: 'FAILED', queuedAt: { gte: since } } });
  }

  lastSent(): Promise<EmailLog | null> {
    return this.prisma.emailLog.findFirst({
      where: { status: 'SENT' },
      orderBy: { sentAt: 'desc' },
    });
  }

  async list(query: EmailLogQuery): Promise<{ items: EmailLogView[]; nextCursor: string | null }> {
    const limit = Math.min(Math.max(query.limit ?? 50, 1), 100);
    const where: Prisma.EmailLogWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.template ? { template: query.template } : {}),
      ...(query.from || query.to
        ? {
            queuedAt: {
              ...(query.from ? { gte: query.from } : {}),
              ...(query.to ? { lt: query.to } : {}),
            },
          }
        : {}),
    };
    if (query.cursor) {
      const anchor = await this.prisma.emailLog.findUnique({
        where: { id: query.cursor },
        select: { id: true, queuedAt: true },
      });
      if (anchor) {
        where.AND = [
          {
            OR: [
              { queuedAt: { lt: anchor.queuedAt } },
              { queuedAt: anchor.queuedAt, id: { lt: anchor.id } },
            ],
          },
        ];
      }
    }
    const rows = await this.prisma.emailLog.findMany({
      where,
      orderBy: [{ queuedAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const page = rows.slice(0, limit);
    return {
      items: page.map(toEmailLogView),
      nextCursor: rows.length > limit ? (page[page.length - 1]?.id ?? null) : null,
    };
  }

  async purge(days: number, now: Date = new Date()): Promise<number> {
    const { count } = await this.prisma.emailLog.deleteMany({
      where: { queuedAt: { lt: new Date(now.getTime() - days * 86_400_000) } },
    });
    return count;
  }
}
