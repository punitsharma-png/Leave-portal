/**
 * Domain events: published after commit (never on rollback), listener failures never reach the
 * user, direct-recipient notifications are written in the same transaction and never duplicated.
 * Works four years ahead and removes everything it creates.
 */
import type { INestApplication } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { addDays, toIsoDate } from '../src/common/dates';
import { DomainEventsService } from '../src/events/domain-events.service';
import { EVENTS } from '../src/events/event-names';
import { RequestSubmittedEvent } from '../src/events/request.event';
import { PrismaService } from '../src/prisma/prisma.service';
import { SettingsService } from '../src/settings/settings.service';
import { sessionCookie, useDefaultSettings } from './session';

const Y = new Date().getUTCFullYear() + 4;

function monday(month: number): Date {
  let date = new Date(Date.UTC(Y, month - 1, 1));
  while (date.getUTCDay() !== 1) date = addDays(date, 1);
  return date;
}
const iso = (date: Date): string => toIsoDate(date);

/** Resolves after the event loop has run pending async listeners. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

describe('Domain events (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let emitter: EventEmitter2;
  const cookies: Record<string, string[]> = {};
  const ids: Record<string, string> = {};
  const created: string[] = [];
  let restoreSettings: () => Promise<void> = async () => undefined;
  const startedAt = new Date();

  const http = () => request(app.getHttpServer());

  async function submitWfh(who: string, date: Date) {
    const res = await http()
      .post('/api/requests')
      .set('Cookie', cookies[who])
      .send({ type: 'WFH', startDate: iso(date), endDate: iso(date) })
      .expect(201);
    created.push(res.body.request.id);
    return res.body.request.id as string;
  }

  /** The direct recipients' rows only (company-wide announcements are covered in fanout.e2e). */
  const notificationsFor = async (requestId: string) =>
    (
      await prisma.notification.findMany({ where: { requestId }, orderBy: { createdAt: 'asc' } })
    ).filter((n) => (n.data as { kind?: string } | null)?.kind === 'direct');

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, { swagger: false });
    await app.init();
    restoreSettings = await useDefaultSettings(app);
    prisma = app.get(PrismaService);
    emitter = app.get(EventEmitter2);
    for (const [key, email, password] of [
      ['karan', 'karan@acme.test', 'Employee@123'],
      ['priya', 'priya@acme.test', 'Employee@123'],
      ['hr', 'hr@acme.test', 'Hr@12345'],
      ['admin', 'admin@acme.test', 'Admin@123'],
    ] as const) {
      cookies[key] = await sessionCookie(app, email, password);
      ids[key] = (await prisma.user.findUniqueOrThrow({ where: { email } })).id;
    }
  });

  afterAll(async () => {
    await prisma.notification.deleteMany({ where: { requestId: { in: created } } });
    await prisma.approval.deleteMany({ where: { requestId: { in: created } } });
    await prisma.auditLog.deleteMany({ where: { entityId: { in: created } } });
    await prisma.request.deleteMany({ where: { id: { in: created } } });
    await prisma.auditLog.deleteMany({
      where: {
        entityType: 'Setting',
        entityId: 'notificationChannels',
        createdAt: { gte: startedAt },
      },
    });
    await restoreSettings();
    await app.close();
  });

  it('notifies the eligible approvers in the same transaction, never the requester', async () => {
    const id = await submitWfh('karan', monday(2));
    const rows = await notificationsFor(id);
    const recipients = rows.map((r) => r.recipientId).sort();
    // Employee requests go to HR and Admin (default routing).
    expect(recipients).toEqual([ids.hr, ids.admin].sort());
    for (const r of rows) {
      expect(r.type).toBe(EVENTS.REQUEST_SUBMITTED);
      expect(r.title).toBe('New WFH request');
      expect(r.message).toMatch(/^Karan Patel: WFH, /);
      expect(r.link).toBe(`/approvals?status=PENDING&id=${id}`);
      expect(r.dedupeKey).toBe(`${EVENTS.REQUEST_SUBMITTED}:${id}:${r.recipientId}`);
      expect(r.isRead).toBe(false);
    }
  });

  it("routes an HR person's own request to Admin only", async () => {
    const id = await submitWfh('priya', monday(3));
    const rows = await notificationsFor(id);
    expect(rows.map((r) => r.recipientId)).toEqual([ids.admin]);
  });

  it('publishes after the commit: a listener already sees the new state', async () => {
    const id = await submitWfh('karan', monday(4));
    const seen: string[] = [];
    const listener = async (event: { requestId: string }) => {
      const r = await prisma.request.findUnique({ where: { id: event.requestId } });
      seen.push(r?.status ?? 'missing');
    };
    emitter.on(EVENTS.REQUEST_APPROVED, listener);
    try {
      await http()
        .post(`/api/approvals/${id}/approve`)
        .set('Cookie', cookies.hr)
        .send({})
        .expect(200);
      await settle();
    } finally {
      emitter.off(EVENTS.REQUEST_APPROVED, listener);
    }
    expect(seen).toEqual(['APPROVED']);
    const rows = await notificationsFor(id);
    const approved = rows.filter((r) => r.type === EVENTS.REQUEST_APPROVED);
    expect(approved.map((r) => r.recipientId)).toEqual([ids.karan]);
    expect(approved[0]?.message).toMatch(/was approved by /);
    expect(approved[0]?.link).toBe('/apply');
  });

  it('emits nothing and writes nothing when the change rolls back', async () => {
    const before = await prisma.notification.count();
    const heard: unknown[] = [];
    const listener = (e: unknown) => heard.push(e);
    emitter.on(EVENTS.REQUEST_SUBMITTED, listener);
    try {
      // A Saturday has no working days: the submission fails validation inside the transaction.
      const saturday = addDays(monday(5), 5);
      await http()
        .post('/api/requests')
        .set('Cookie', cookies.karan)
        .send({ type: 'WFH', startDate: iso(saturday), endDate: iso(saturday) })
        .expect(422);
      await settle();
    } finally {
      emitter.off(EVENTS.REQUEST_SUBMITTED, listener);
    }
    expect(heard).toHaveLength(0);
    expect(await prisma.notification.count()).toBe(before);
  });

  it('a decision raced by two approvers announces once', async () => {
    const id = await submitWfh('karan', monday(6));
    const heard: unknown[] = [];
    const listener = (e: unknown) => heard.push(e);
    emitter.on(EVENTS.REQUEST_APPROVED, listener);
    try {
      const results = await Promise.all([
        http().post(`/api/approvals/${id}/approve`).set('Cookie', cookies.hr).send({}),
        http().post(`/api/approvals/${id}/approve`).set('Cookie', cookies.admin).send({}),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      await settle();
    } finally {
      emitter.off(EVENTS.REQUEST_APPROVED, listener);
    }
    expect(heard).toHaveLength(1);
    const approved = (await notificationsFor(id)).filter((r) => r.type === EVENTS.REQUEST_APPROVED);
    expect(approved).toHaveLength(1);
  });

  it('a failing listener never fails or blocks the action', async () => {
    const id = await submitWfh('karan', monday(7));
    const boom = () => {
      throw new Error('listener exploded');
    };
    const slow = () => new Promise((resolve) => setTimeout(resolve, 5_000));
    emitter.on(EVENTS.REQUEST_REJECTED, boom);
    emitter.on(EVENTS.REQUEST_REJECTED, slow, { async: true });
    try {
      const started = Date.now();
      await http()
        .post(`/api/approvals/${id}/reject`)
        .set('Cookie', cookies.hr)
        .send({ comment: 'Team offsite that day' })
        .expect(200);
      expect(Date.now() - started).toBeLessThan(4_000);
    } finally {
      emitter.off(EVENTS.REQUEST_REJECTED, boom);
      emitter.off(EVENTS.REQUEST_REJECTED, slow);
    }
    const rejected = (await notificationsFor(id)).filter((r) => r.type === EVENTS.REQUEST_REJECTED);
    expect(rejected.map((r) => r.recipientId)).toEqual([ids.karan]);
    expect(rejected[0]?.message).toContain('"Team offsite that day"');
  });

  it('recording the same event twice never duplicates a notification', async () => {
    const id = await submitWfh('karan', monday(8));
    const events = app.get(DomainEventsService);
    await prisma.$transaction(async (tx) => {
      await events.recordInTx(tx, new RequestSubmittedEvent(id, ids.karan, ids.karan));
    });
    const rows = await notificationsFor(id);
    expect(rows).toHaveLength(2); // still one per approver
  });

  it('cancelling notifies approvers; a reversal also tells the employee, never the actor', async () => {
    const pending = await submitWfh('karan', monday(9));
    await http()
      .post(`/api/requests/${pending}/cancel`)
      .set('Cookie', cookies.karan)
      .send({})
      .expect(200);
    const cancelled = (await notificationsFor(pending)).filter(
      (r) => r.type === EVENTS.REQUEST_CANCELLED,
    );
    expect(cancelled.map((r) => r.recipientId).sort()).toEqual([ids.hr, ids.admin].sort());
    expect(cancelled[0]?.message).toMatch(/^Karan Patel cancelled their WFH/);

    const approved = await submitWfh('karan', monday(10));
    await http()
      .post(`/api/approvals/${approved}/approve`)
      .set('Cookie', cookies.hr)
      .send({})
      .expect(200);
    await http()
      .post(`/api/approvals/${approved}/reverse`)
      .set('Cookie', cookies.hr)
      .send({ comment: 'Client visit moved' })
      .expect(200);
    const reversed = (await notificationsFor(approved)).filter(
      (r) => r.type === EVENTS.REQUEST_CANCELLED,
    );
    expect(reversed.map((r) => r.recipientId).sort()).toEqual([ids.admin, ids.karan].sort());
    const toKaran = reversed.find((r) => r.recipientId === ids.karan);
    expect(toKaran?.message).toContain('cancelled your approved WFH');
    expect(toKaran?.message).toContain('"Client visit moved"');
  });

  it('respects the in-app switch in notificationChannels', async () => {
    const settings = app.get(SettingsService);
    const channels = settings.get('notificationChannels');
    await settings.update(
      'notificationChannels',
      { ...channels, [EVENTS.REQUEST_SUBMITTED]: { inApp: false, email: true } },
      ids.admin,
    );
    try {
      const id = await submitWfh('karan', monday(11));
      expect(await notificationsFor(id)).toHaveLength(0);
    } finally {
      await settings.update('notificationChannels', channels, ids.admin);
    }
  });
});
