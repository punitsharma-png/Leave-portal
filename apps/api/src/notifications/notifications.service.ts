import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type Notification } from '@prisma/client';
import type { Db } from '../audit/audit.service';
import type { EventName } from '../events/event-names';
import { PrismaService } from '../prisma/prisma.service';

export const FANOUT_CHUNK = 500;

/** `data.kind`: a direct recipient (requester / approver) or a company-wide announcement. */
export type NotificationKind = 'direct' | 'announcement';
export const MAX_PAGE = 50;

/** Notifications that are not about a domain event (setup problems for Admins). */
export const SYSTEM_NOTIFICATIONS = {
  EMAIL_PROBLEM: 'system.email_problem',
} as const;
export type SystemNotificationType =
  (typeof SYSTEM_NOTIFICATIONS)[keyof typeof SYSTEM_NOTIFICATIONS];
export type NotificationType = EventName | SystemNotificationType;

export interface NotificationInput {
  recipientId: string;
  type: NotificationType;
  title: string;
  message: string;
  link: string | null;
  requestId?: string | null;
  planId?: string | null;
  /** default 'direct' */
  kind?: NotificationKind;
  /** extra JSON stored with the row (merged with `kind`) */
  data?: Prisma.InputJsonObject;
  /** entity the event is about (request or plan id); with type + recipient it forms the dedupe key */
  entityId: string;
}

export interface NotificationView {
  id: string;
  type: string;
  title: string;
  message: string;
  link: string | null;
  /** an announcement about a colleague, or about something of mine */
  kind: NotificationKind;
  isRead: boolean;
  createdAt: string;
}

export interface NotificationPage {
  items: NotificationView[];
  /** pass back as `cursor` for the next page; null on the last page */
  nextCursor: string | null;
}

/** `<event>:<entityId>:<recipientId>`: a retried job never creates a second row. */
export function dedupeKey(type: string, entityId: string, recipientId: string): string {
  return `${type}:${entityId}:${recipientId}`;
}

function kindOf(data: Prisma.JsonValue): NotificationKind {
  return typeof data === 'object' &&
    data !== null &&
    !Array.isArray(data) &&
    data.kind === 'announcement'
    ? 'announcement'
    : 'direct';
}

export function toNotificationView(n: Notification): NotificationView {
  return {
    id: n.id,
    type: n.type,
    title: n.title,
    message: n.message,
    link: n.link,
    kind: kindOf(n.data),
    isRead: n.isRead,
    createdAt: n.createdAt.toISOString(),
  };
}

function toRow(input: NotificationInput): Prisma.NotificationCreateManyInput {
  return {
    recipientId: input.recipientId,
    type: input.type,
    title: input.title,
    message: input.message,
    link: input.link,
    requestId: input.requestId ?? null,
    planId: input.planId ?? null,
    data: { ...input.data, kind: input.kind ?? 'direct' },
    dedupeKey: dedupeKey(input.type, input.entityId, input.recipientId),
  };
}

/**
 * In-app notifications. Every read/write is scoped to the recipient passed by the caller (the
 * logged-in user in the controller): a user can never read or change someone else's rows.
 */
@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Direct recipients, inside the caller's transaction. Duplicates (same dedupe key) are skipped. */
  async createInTx(tx: Db, inputs: NotificationInput[]): Promise<number> {
    if (inputs.length === 0) return 0;
    const { count } = await tx.notification.createMany({
      data: inputs.map(toRow),
      skipDuplicates: true,
    });
    return count;
  }

  /**
   * Fan-out / system notices: chunks of FANOUT_CHUNK rows, idempotent through the dedupe key.
   * Returns only the rows created now (not duplicates), so the caller can push exactly those live.
   */
  async createMany(inputs: NotificationInput[]): Promise<Notification[]> {
    const created: Notification[] = [];
    for (let i = 0; i < inputs.length; i += FANOUT_CHUNK) {
      const rows = await this.prisma.notification.createManyAndReturn({
        data: inputs.slice(i, i + FANOUT_CHUNK).map(toRow),
        skipDuplicates: true,
      });
      created.push(...rows);
    }
    return created;
  }

  /**
   * The direct-recipient rows one event created (pushed live after commit). Announcement rows are
   * excluded: the fan-out job pushes those itself as it creates them.
   */
  async directForEvent(
    type: EventName,
    entity: { requestId?: string; planId?: string; entityId?: string },
  ): Promise<Notification[]> {
    if (!entity.requestId && !entity.planId) {
      // Other entities (comp-off) have no column of their own: their dedupe key carries the id.
      if (!entity.entityId) return [];
      return this.prisma.notification.findMany({
        where: {
          type,
          dedupeKey: { startsWith: `${type}:${entity.entityId}:` },
          data: { path: ['kind'], equals: 'direct' },
        },
      });
    }
    return this.prisma.notification.findMany({
      where: {
        type,
        ...(entity.requestId ? { requestId: entity.requestId } : { planId: entity.planId }),
        data: { path: ['kind'], equals: 'direct' },
      },
    });
  }

  /** Newest first, cursor = the last id of the previous page. */
  async list(
    recipientId: string,
    options: { cursor?: string; unreadOnly?: boolean; limit?: number },
  ): Promise<NotificationPage> {
    const limit = Math.min(Math.max(options.limit ?? 20, 1), MAX_PAGE);
    const where: Prisma.NotificationWhereInput = {
      recipientId,
      ...(options.unreadOnly ? { isRead: false } : {}),
    };
    if (options.cursor) {
      // The cursor must be one of this user's rows; anything else starts from the top.
      const anchor = await this.prisma.notification.findFirst({
        where: { id: options.cursor, recipientId },
        select: { id: true, createdAt: true },
      });
      if (anchor) {
        where.OR = [
          { createdAt: { lt: anchor.createdAt } },
          { createdAt: anchor.createdAt, id: { lt: anchor.id } },
        ];
      }
    }
    const rows = await this.prisma.notification.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const page = rows.slice(0, limit);
    return {
      items: page.map(toNotificationView),
      nextCursor: rows.length > limit ? (page[page.length - 1]?.id ?? null) : null,
    };
  }

  unreadCount(recipientId: string): Promise<number> {
    return this.prisma.notification.count({ where: { recipientId, isRead: false } });
  }

  async markRead(recipientId: string, id: string): Promise<NotificationView> {
    await this.prisma.notification.updateMany({
      where: { id, recipientId, isRead: false },
      data: { isRead: true, readAt: new Date() },
    });
    const row = await this.prisma.notification.findFirst({ where: { id, recipientId } });
    // Someone else's id looks exactly like a missing one.
    if (!row) throw new NotFoundException('Notification not found');
    return toNotificationView(row);
  }

  async markAllRead(recipientId: string): Promise<number> {
    const { count } = await this.prisma.notification.updateMany({
      where: { recipientId, isRead: false },
      data: { isRead: true, readAt: new Date() },
    });
    return count;
  }

  /** Read notifications older than `days`. Unread ones are kept. */
  async purgeRead(days: number, now: Date = new Date()): Promise<number> {
    const before = new Date(now.getTime() - days * 86_400_000);
    const { count } = await this.prisma.notification.deleteMany({
      where: { isRead: true, createdAt: { lt: before } },
    });
    return count;
  }
}
