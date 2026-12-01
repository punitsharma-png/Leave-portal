/**
 * Fan-out after commit: personal emails (Reply-To / From name rules), the company-wide
 * announcement (audience, privacy, BCC batches, idempotency) and the channel switches.
 * Works six years ahead; removes every row it creates.
 */
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { addDays, toIsoDate } from '../src/common/dates';
import { EVENTS } from '../src/events/event-names';
import type { StoredPayload } from '../src/mail/email-log.service';
import { MAIL_TRANSPORT } from '../src/mail/transports/mail-transport';
import { ConsoleTransport } from '../src/mail/transports/console.transport';
import { AnnounceProcessor } from '../src/notifications/processors/announce.processor';
import { PrismaService } from '../src/prisma/prisma.service';
import { SettingsService } from '../src/settings/settings.service';
import { sessionCookie, useDefaultSettings } from './session';

jest.setTimeout(60_000);

const Y = new Date().getUTCFullYear() + 6;
function monday(month: number): Date {
  let date = new Date(Date.UTC(Y, month - 1, 1));
  while (date.getUTCDay() !== 1) date = addDays(date, 1);
  return date;
}
const iso = (d: Date) => toIsoDate(d);

async function eventually<T>(
  fn: () => Promise<T | null | undefined | false>,
  ms = 15_000,
): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > until) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 100));
  }
}

describe('Fan-out (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let settings: SettingsService;
  const cookies: Record<string, string[]> = {};
  const users: Record<string, { id: string; email: string }> = {};
  const created: string[] = [];
  const startedAt = new Date();
  let restoreSettings: () => Promise<void> = async () => undefined;

  const api = () => request(app.getHttpServer());
  const submit = async (who: string, body: object) => {
    const res = await api()
      .post('/api/requests')
      .set('Cookie', cookies[who])
      .send(body)
      .expect(201);
    created.push(res.body.request.id);
    return res.body.request.id as string;
  };
  const logsFor = (requestId: string, template: string) =>
    prisma.emailLog.findMany({ where: { requestId, template }, orderBy: { queuedAt: 'asc' } });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MAIL_TRANSPORT)
      .useValue(new ConsoleTransport())
      .compile();
    app = moduleRef.createNestApplication({ logger: ['error'] });
    configureApp(app, { swagger: false });
    await app.init();
    restoreSettings = await useDefaultSettings(app);
    prisma = app.get(PrismaService);
    settings = app.get(SettingsService);
    for (const [key, email, password] of [
      ['karan', 'karan@acme.test', 'Employee@123'],
      ['priya', 'priya@acme.test', 'Employee@123'],
      ['hr', 'hr@acme.test', 'Hr@12345'],
      ['admin', 'admin@acme.test', 'Admin@123'],
    ] as const) {
      cookies[key] = await sessionCookie(app, email, password);
      const u = await prisma.user.findUniqueOrThrow({
        where: { email },
        select: { id: true, email: true },
      });
      users[key] = u;
    }
  });

  afterAll(async () => {
    await prisma.notification.deleteMany({ where: { requestId: { in: created } } });
    await prisma.emailLog.deleteMany({ where: { requestId: { in: created } } });
    await prisma.approval.deleteMany({ where: { requestId: { in: created } } });
    await prisma.auditLog.deleteMany({ where: { entityId: { in: created } } });
    await prisma.request.deleteMany({ where: { id: { in: created } } });
    // Requests were deleted: drop the balance rows (and pending holds) they created in year Y.
    await prisma.leaveBalance.deleteMany({
      where: { year: Y, userId: { in: Object.values(users).map((u) => u.id) } },
    });
    await prisma.auditLog.deleteMany({
      where: { entityType: 'Setting', createdAt: { gte: startedAt } },
    });
    await restoreSettings();
    await app.close();
  });

  it('emails the approvers once, from "<Employee> via LeaveApp", Reply-To the employee', async () => {
    const id = await submit('karan', {
      type: 'LEAVE',
      leaveTypeId: (await prisma.leaveType.findUniqueOrThrow({ where: { name: 'Casual' } })).id,
      startDate: iso(monday(2)),
      endDate: iso(addDays(monday(2), 1)),
      reason: 'Family function',
    });
    const [log] = await eventually(async () => {
      const l = await logsFor(id, 'request-submitted');
      return l.length > 0 ? l : null;
    });
    expect(log?.toAddresses.sort()).toEqual([users.hr.email, users.admin.email].sort());
    const payload = log?.payload as unknown as StoredPayload<'request-submitted'>;
    expect(payload.fromName).toBe('Karan Patel via LeaveApp');
    expect(payload.replyTo).toBe(users.karan.email);
    // ...and, with MAIL_SEND_AS_DOMAIN, it goes out from Karan's own mailbox.
    expect(payload.sendAs).toEqual({ address: users.karan.email, name: 'Karan Patel' });
    expect(log?.subject).toMatch(/^Leave request: Karan, Casual leave, /);
  });

  it('on approval: a personal email from "<Approver> (HR)", then an announcement to everyone else', async () => {
    await settings.update('announcementBatchSize', 3, users.admin.id);
    const id = await submit('priya', {
      type: 'WFH',
      startDate: iso(monday(3)),
      endDate: iso(monday(3)),
      reason: 'Secret reason',
    });
    await api()
      .post(`/api/approvals/${id}/approve`)
      .set('Cookie', cookies.admin)
      .send({})
      .expect(200);

    const personal = await eventually(async () => (await logsFor(id, 'request-approved'))[0]);
    expect(personal.toAddresses).toEqual([users.priya.email]);
    const payload = personal.payload as unknown as StoredPayload<'request-approved'>;
    const admin = await prisma.user.findUniqueOrThrow({
      where: { id: users.admin.id },
      select: { name: true, role: { select: { name: true } } },
    });
    expect(payload.fromName).toBe(`${admin.name} (${admin.role.name}) via LeaveApp`);
    expect(payload.replyTo).toBe(users.admin.email);

    // Audience: every active account except Priya's two accounts (employee + HR staff).
    const active = await prisma.user.findMany({
      where: { isActive: true },
      select: { id: true, email: true },
    });
    const expected = active.filter((u) => u.id !== users.priya.id && u.id !== users.hr.id);
    const rows = await eventually(async () => {
      const r = await prisma.notification.findMany({
        where: { requestId: id, data: { path: ['kind'], equals: 'announcement' } },
      });
      return r.length === expected.length ? r : null;
    });
    expect(rows.map((r) => r.recipientId).sort()).toEqual(expected.map((u) => u.id).sort());
    expect(rows[0]).toMatchObject({ type: EVENTS.REQUEST_APPROVED, link: '/presence' });
    expect(rows[0]?.title).toBe('Priya Sharma is WFH');

    const batches = await eventually(async () => {
      const l = await logsFor(id, 'leave-announcement');
      return l.length > 0 ? l : null;
    });
    const emails = [...new Set(expected.map((u) => u.email.toLowerCase()))];
    expect(batches).toHaveLength(Math.ceil(emails.length / 3));
    expect(batches.every((b) => b.bccAddresses.length <= 3)).toBe(true);
    expect(batches.flatMap((b) => b.bccAddresses).sort()).toEqual(emails.sort());
    expect(
      batches.every(
        (b) => b.toAddresses.length === 1 && !b.bccAddresses.includes(b.toAddresses[0] ?? ''),
      ),
    ).toBe(true);
    // Privacy: never the reason, and no leave type by default.
    for (const b of batches) expect(JSON.stringify(b.payload)).not.toContain('Secret reason');

    // Running the job again (a retry) creates nothing new.
    const again = await app
      .get(AnnounceProcessor)
      .announce({ kind: 'request', entityId: id, event: EVENTS.REQUEST_APPROVED });
    expect(again).toMatchObject({ inApp: 0, emailBatches: 0 });
  });

  it('a rejection email carries the comment and Reply-To the approver', async () => {
    const id = await submit('karan', {
      type: 'WFH',
      startDate: iso(monday(4)),
      endDate: iso(monday(4)),
    });
    await api()
      .post(`/api/approvals/${id}/reject`)
      .set('Cookie', cookies.hr)
      .send({ comment: 'Client workshop on site' })
      .expect(200);
    const log = await eventually(async () => (await logsFor(id, 'request-rejected'))[0]);
    const payload = log.payload as unknown as StoredPayload<'request-rejected'>;
    expect(payload.data.comment).toBe('Client workshop on site');
    expect(payload.replyTo).toBe(users.hr.email);
    expect(payload.fromName).toBe('Priya Sharma (HR) via LeaveApp');
    // No announcement for a rejection.
    expect(await logsFor(id, 'leave-announcement')).toHaveLength(0);
  });

  it('honours the email switch and "announce to everyone"', async () => {
    const channels = settings.get('notificationChannels');
    await settings.update(
      'notificationChannels',
      { ...channels, [EVENTS.REQUEST_SUBMITTED]: { inApp: true, email: false } },
      users.admin.id,
    );
    await settings.update('announceToEveryone', false, users.admin.id);
    try {
      const id = await submit('karan', {
        type: 'WFH',
        startDate: iso(monday(5)),
        endDate: iso(monday(5)),
      });
      await api()
        .post(`/api/approvals/${id}/approve`)
        .set('Cookie', cookies.hr)
        .send({})
        .expect(200);
      await eventually(async () => (await logsFor(id, 'request-approved'))[0]);
      await new Promise((r) => setTimeout(r, 1_000));
      expect(await logsFor(id, 'request-submitted')).toHaveLength(0);
      expect(await logsFor(id, 'leave-announcement')).toHaveLength(0);
      const announced = await prisma.notification.count({
        where: { requestId: id, data: { path: ['kind'], equals: 'announcement' } },
      });
      expect(announced).toBe(0);
    } finally {
      await settings.update('notificationChannels', channels, users.admin.id);
      await settings.update('announceToEveryone', true, users.admin.id);
    }
  });

  it('does not announce a request that was reversed before the job ran', async () => {
    const id = await submit('karan', {
      type: 'WFH',
      startDate: iso(monday(6)),
      endDate: iso(monday(6)),
    });
    await prisma.request.update({ where: { id }, data: { status: 'CANCELLED' } });
    const result = await app
      .get(AnnounceProcessor)
      .announce({ kind: 'request', entityId: id, event: EVENTS.REQUEST_APPROVED });
    expect(result.skipped).toBe('no longer approved');
  });
});
