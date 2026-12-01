/**
 * Mail: EmailLog lifecycle, retries vs permanent failures, idempotent sending, the Admin alert,
 * stuck-email requeue, the Admin endpoints, and a real trip through the BullMQ email queue
 * (needs Redis). The transport is a controllable fake; removes every row it creates.
 */
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { EmailLogService } from '../src/mail/email-log.service';
import { MailService } from '../src/mail/mail.service';
import {
  MAIL_TRANSPORT,
  type MailTransport,
  type OutgoingMail,
  type SendResult,
} from '../src/mail/transports/mail-transport';
import { MaintenanceProcessor } from '../src/maintenance/maintenance.processor';
import { SYSTEM_NOTIFICATIONS } from '../src/notifications/notifications.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { JOB_IDS, QUEUES } from '../src/queue/queue.constants';
import { RedisService } from '../src/queue/redis.service';
import { sessionCookie, useDefaultSettings } from './session';

/** Fails the next `failures` sends with `error`, then succeeds; records what it sent. */
class FakeTransport implements MailTransport {
  readonly name = 'console' as const;
  sent: OutgoingMail[] = [];
  failures: unknown[] = [];
  send(mail: OutgoingMail): Promise<SendResult> {
    const next = this.failures.shift();
    if (next) return Promise.reject(next);
    this.sent.push(mail);
    return Promise.resolve({ messageId: `fake-${this.sent.length}` });
  }
}

const httpError = (status: number) =>
  Object.assign(new Error(`Request failed with status ${status}`), { response: { status } });

jest.setTimeout(30_000);

describe('Mail (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let mail: MailService;
  let logs: EmailLogService;
  const transport = new FakeTransport();
  const cookies: Record<string, string[]> = {};
  const created: string[] = [];
  let adminIds: string[] = [];
  const startedAt = new Date();
  let restoreSettings: () => Promise<void> = async () => undefined;

  const api = () => request(app.getHttpServer());
  const enqueueTest = async (to = 'someone@example.com') => {
    const log = await mail.enqueue({
      template: 'test-email',
      data: { requestedBy: 'E2E', sentAt: 'now' },
      to: [to],
    });
    if (!log) throw new Error('not enqueued');
    created.push(log.id);
    return log;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MAIL_TRANSPORT)
      .useValue(transport)
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app, { swagger: false });
    await app.init();
    restoreSettings = await useDefaultSettings(app);
    prisma = app.get(PrismaService);
    mail = app.get(MailService);
    logs = app.get(EmailLogService);
    // The manual-delivery tests below must not race the real worker: pause the queue, and resume
    // it only for the "through the BullMQ email queue" group.
    if (await app.get(RedisService).ping())
      await app.get<Queue>(getQueueToken(QUEUES.EMAIL)).pause();
    cookies.admin = await sessionCookie(app, 'admin@acme.test', 'Admin@123');
    cookies.hr = await sessionCookie(app, 'hr@acme.test', 'Hr@12345');
    cookies.karan = await sessionCookie(app, 'karan@acme.test', 'Employee@123');
    adminIds = (
      await prisma.user.findMany({
        where: { isActive: true, role: { permissions: { has: 'settings.manage' } } },
        select: { id: true },
      })
    ).map((u) => u.id);
  });

  beforeEach(() => {
    transport.sent = [];
    transport.failures = [];
  });

  afterAll(async () => {
    await app
      .get<Queue>(getQueueToken(QUEUES.EMAIL))
      .resume()
      .catch(() => undefined);
    await prisma.emailLog.deleteMany({
      where: {
        OR: [{ id: { in: created } }, { template: 'test-email', queuedAt: { gte: startedAt } }],
      },
    });
    await prisma.notification.deleteMany({
      where: { type: SYSTEM_NOTIFICATIONS.EMAIL_PROBLEM, createdAt: { gte: startedAt } },
    });
    await restoreSettings();
    await app.close();
  });

  it('records the email before queueing it, then sends it once (idempotent)', async () => {
    const log = await enqueueTest('Someone@Example.com ');
    expect(log.status).toBe('QUEUED');
    expect(log.toAddresses).toEqual(['someone@example.com']);
    expect(log.subject).toBe('LeaveApp test email');

    const first = await mail.deliver(log.id, false);
    expect(first.status).toBe('sent');
    const again = await mail.deliver(log.id, false);
    expect(again.status).toBe('already-sent');
    expect(transport.sent).toHaveLength(1);

    const stored = await logs.find(log.id);
    expect(stored).toMatchObject({ status: 'SENT', attempts: 1, providerMessageId: 'fake-1' });
    expect(stored?.sentAt).not.toBeNull();
    expect(transport.sent[0]?.html).toContain('<table');
    expect(transport.sent[0]?.text).toContain('Email delivery is working');
  });

  it('keeps a retryable failure QUEUED with the error, and fails it on the last attempt', async () => {
    const log = await enqueueTest();
    transport.failures = [
      Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }),
      httpError(503),
    ];
    const first = await mail.deliver(log.id, false);
    expect(first).toMatchObject({ status: 'failed', kind: 'retry', final: false });
    expect(await logs.find(log.id)).toMatchObject({ status: 'QUEUED', attempts: 1 });

    const last = await mail.deliver(log.id, true);
    expect(last).toMatchObject({ status: 'failed', kind: 'retry', final: true });
    const stored = await logs.find(log.id);
    expect(stored).toMatchObject({ status: 'FAILED', attempts: 2 });
    expect(stored?.lastError).toBe('HTTP 503: Request failed with status 503');
  });

  it('fails a permanent error at once, without retrying', async () => {
    const log = await enqueueTest();
    transport.failures = [httpError(400)];
    const outcome = await mail.deliver(log.id, false);
    expect(outcome).toMatchObject({ status: 'failed', kind: 'permanent', final: true });
    expect(await logs.find(log.id)).toMatchObject({ status: 'FAILED', attempts: 1 });
  });

  it('alerts every Admin in-app on an auth / delegation failure, once per day', async () => {
    for (let i = 0; i < 2; i++) {
      const log = await enqueueTest();
      transport.failures = [new Error('unauthorized_client: Client is unauthorized')];
      expect(await mail.deliver(log.id, false)).toMatchObject({ kind: 'auth', final: true });
    }
    const alerts = await prisma.notification.findMany({
      where: { type: SYSTEM_NOTIFICATIONS.EMAIL_PROBLEM, createdAt: { gte: startedAt } },
    });
    expect(alerts.map((a) => a.recipientId).sort()).toEqual([...adminIds].sort());
    expect(alerts[0]).toMatchObject({ title: 'Email setup problem', link: '/admin/email' });
  });

  it('a manual retry puts a FAILED email back in the queue; a SENT one cannot be retried', async () => {
    const log = await enqueueTest();
    transport.failures = [httpError(400)];
    await mail.deliver(log.id, false);
    const retried = await api()
      .post(`/api/admin/email/logs/${log.id}/retry`)
      .set('Cookie', cookies.admin)
      .expect(200);
    expect(retried.body.status).toBe('QUEUED');
    await mail.deliver(log.id, false);
    await api()
      .post(`/api/admin/email/logs/${log.id}/retry`)
      .set('Cookie', cookies.admin)
      .expect(400);
  });

  it('Admin endpoints: test email, status and log filters; HR and employees are refused', async () => {
    const res = await api()
      .post('/api/admin/email/test')
      .set('Cookie', cookies.admin)
      .send({ to: 'it@example.com' })
      .expect(200);
    expect(res.body).toMatchObject({ status: 'SENT', template: 'test-email', recipients: 1 });
    created.push(res.body.id);
    expect(transport.sent[0]?.to).toEqual(['it@example.com']);

    const status = await api()
      .get('/api/admin/email/status')
      .set('Cookie', cookies.admin)
      .expect(200);
    expect(status.body).toMatchObject({ transport: 'console', fromName: 'LeaveApp' });
    expect(status.body.lastSentAt).not.toBeNull();

    const failed = await api()
      .get('/api/admin/email/logs?status=FAILED&template=test-email')
      .set('Cookie', cookies.admin)
      .expect(200);
    expect((failed.body.items as { status: string }[]).every((i) => i.status === 'FAILED')).toBe(
      true,
    );
    expect(failed.body.items.length).toBeGreaterThan(0);

    await api().get('/api/admin/email/logs?status=NOPE').set('Cookie', cookies.admin).expect(400);
    await api()
      .post('/api/admin/email/test')
      .set('Cookie', cookies.admin)
      .send({ to: 'x' })
      .expect(400);
    for (const who of ['hr', 'karan']) {
      await api().get('/api/admin/email/logs').set('Cookie', cookies[who]).expect(403);
      await api()
        .post('/api/admin/email/test')
        .set('Cookie', cookies[who])
        .send({ to: 'a@b.co' })
        .expect(403);
    }
  });

  describe('send as each person (MAIL_SEND_AS_DOMAIN=acme.test)', () => {
    const karan = { name: 'Karan Patel', email: 'Karan@Acme.test' };
    const enqueueAs = async (person: { name: string; email: string }, label?: string) => {
      const log = await mail.enqueue({
        template: 'test-email',
        data: { requestedBy: 'E2E', sentAt: 'now' },
        to: ['hr@acme.test'],
        replyTo: person.email,
        ...mail.identity(person, label),
      });
      if (!log) throw new Error('not enqueued');
      created.push(log.id);
      return log;
    };

    it('an email about a person is sent FROM their own mailbox, with no Reply-To needed', async () => {
      const log = await enqueueAs(karan);
      expect((log.payload as { sendAs?: unknown }).sendAs).toEqual({
        address: 'karan@acme.test',
        name: 'Karan Patel',
      });
      expect(await mail.deliver(log.id, false)).toMatchObject({ status: 'sent' });
      expect(transport.sent[0]).toMatchObject({
        fromAddress: 'karan@acme.test',
        fromName: 'Karan Patel',
        replyTo: null,
        to: ['hr@acme.test'],
      });
    });

    it('an approver is shown with their role: "Priya Sharma (HR)" from hr@', async () => {
      const log = await enqueueAs(
        { name: 'Priya Sharma', email: 'hr@acme.test' },
        'Priya Sharma (HR)',
      );
      await mail.deliver(log.id, false);
      expect(transport.sent[0]).toMatchObject({
        fromAddress: 'hr@acme.test',
        fromName: 'Priya Sharma (HR)',
      });
    });

    it('an address outside the domain is never sent as: shared sender, "via LeaveApp", Reply-To the person', async () => {
      const log = await enqueueAs({ name: 'Guest Person', email: 'guest@elsewhere.com' });
      expect((log.payload as { sendAs?: unknown }).sendAs).toBeNull();
      await mail.deliver(log.id, false);
      expect(transport.sent[0]).toMatchObject({
        fromAddress: mail.senderAddress,
        fromName: 'Guest Person via LeaveApp',
        replyTo: 'guest@elsewhere.com',
      });
    });

    it('when Google cannot send as the person (no mailbox), it falls back to the shared sender and still sends', async () => {
      const log = await enqueueAs(karan);
      transport.failures = [httpError(400)]; // the first attempt, as Karan, is refused
      const outcome = await mail.deliver(log.id, false);
      expect(outcome).toMatchObject({ status: 'sent' });
      expect(transport.sent).toHaveLength(1);
      expect(transport.sent[0]).toMatchObject({
        fromAddress: mail.senderAddress,
        fromName: 'Karan Patel via LeaveApp',
        replyTo: 'Karan@Acme.test',
      });
    });

    it('a temporary error (rate limit) is retried AS the person, not swapped for the shared sender', async () => {
      const log = await enqueueAs(karan);
      transport.failures = [httpError(429)];
      const outcome = await mail.deliver(log.id, false);
      expect(outcome).toMatchObject({ status: 'failed', kind: 'retry', final: false });
      expect(transport.sent).toHaveLength(0);
      const again = await mail.deliver(log.id, false);
      expect(again).toMatchObject({ status: 'sent' });
      expect(transport.sent[0]).toMatchObject({ fromAddress: 'karan@acme.test' });
    });
  });

  it('purges email log rows older than 90 days', async () => {
    const old = await enqueueTest();
    await prisma.emailLog.update({
      where: { id: old.id },
      data: { queuedAt: new Date(Date.now() - 91 * 86_400_000) },
    });
    const recent = await enqueueTest();
    await app.get(MaintenanceProcessor).purge();
    expect(await logs.find(old.id)).toBeNull();
    expect(await logs.find(recent.id)).not.toBeNull();
  });

  describe('through the BullMQ email queue (Redis)', () => {
    let queue: Queue;
    beforeAll(async () => {
      if (!(await app.get(RedisService).ping())) {
        throw new Error(
          'Redis is not reachable on REDIS_URL: start Redis / Memurai for these tests',
        );
      }
      queue = app.get<Queue>(getQueueToken(QUEUES.EMAIL));
      await queue.resume();
    });
    afterAll(async () => {
      await queue.pause();
    });

    const waitForStatus = async (id: string, status: string, ms = 10_000) => {
      const until = Date.now() + ms;
      while (Date.now() < until) {
        const log = await logs.find(id);
        if (log?.status === status) return log;
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error(
        `Email ${id} never reached ${status}; it is ${(await logs.find(id))?.status}`,
      );
    };

    it('the worker sends a queued email', async () => {
      const log = await enqueueTest();
      const sent = await waitForStatus(log.id, 'SENT');
      expect(sent.attempts).toBe(1);
    });

    it('requeues a QUEUED email whose job was lost (Redis outage) and never double-sends', async () => {
      const log = await enqueueTest();
      await waitForStatus(log.id, 'SENT');
      // Simulate a lost job: a row stuck in QUEUED for 10 minutes with no job in Redis.
      const lost = await enqueueTest('lost@example.com');
      await new Promise((r) => setTimeout(r, 50));
      await (await queue.getJob(JOB_IDS.email(lost.id)))?.remove().catch(() => undefined);
      await prisma.emailLog.update({
        where: { id: lost.id },
        data: { status: 'QUEUED', queuedAt: new Date(Date.now() - 10 * 60_000), sentAt: null },
      });
      transport.sent = [];
      const requeued = await mail.requeueStuck();
      expect(requeued).toBeGreaterThanOrEqual(1);
      await waitForStatus(lost.id, 'SENT');
      expect(
        transport.sent.filter((m) => m.to.includes('lost@example.com')).length,
      ).toBeLessThanOrEqual(1);
    });
  });
});
