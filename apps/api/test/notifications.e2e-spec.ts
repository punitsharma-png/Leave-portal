/**
 * Notifications API: cursor pagination, unread count, mark read / read all, ownership isolation,
 * the purge job and live delivery over SSE through Redis pub/sub (needs Redis running).
 * Removes every notification and request it creates.
 */
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { addDays, toIsoDate } from '../src/common/dates';
import { EVENTS } from '../src/events/event-names';
import { MaintenanceProcessor } from '../src/maintenance/maintenance.processor';
import { NotificationsService } from '../src/notifications/notifications.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { RedisService } from '../src/queue/redis.service';
import { sessionCookie, useDefaultSettings } from './session';

const MARK = `e2e-notif-${randomUUID()}`;
const Y = new Date().getUTCFullYear() + 5;

interface SseEvent {
  event: string;
  data: unknown;
}

/** Opens the SSE stream with a session cookie and collects parsed events. */
function openStream(port: number, cookie: string[]) {
  const events: SseEvent[] = [];
  let buffer = '';
  let res: http.IncomingMessage | null = null;
  const req = http.get(
    {
      host: '127.0.0.1',
      port,
      path: '/api/notifications/stream',
      headers: { Cookie: cookie.join('; ') },
    },
    (response) => {
      res = response;
      response.setEncoding('utf8');
      response.on('data', (chunk: string) => {
        buffer += chunk;
        let index: number;
        while ((index = buffer.indexOf('\n\n')) >= 0) {
          const block = buffer.slice(0, index);
          buffer = buffer.slice(index + 2);
          const event = /^event: (.*)$/m.exec(block)?.[1] ?? 'message';
          const data = /^data: (.*)$/m.exec(block)?.[1];
          events.push({ event, data: data ? (JSON.parse(data) as unknown) : null });
        }
      });
    },
  );
  const waitFor = async (predicate: (e: SseEvent) => boolean, ms = 5_000): Promise<SseEvent> => {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      const found = events.find(predicate);
      if (found) return found;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`No matching SSE event within ${ms} ms; got ${JSON.stringify(events)}`);
  };
  return {
    events,
    waitFor,
    status: () => (res as http.IncomingMessage | null)?.statusCode,
    headers: () => (res as http.IncomingMessage | null)?.headers,
    close: () => req.destroy(),
  };
}

describe('Notifications (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let service: NotificationsService;
  let port: number;
  const cookies: Record<string, string[]> = {};
  const ids: Record<string, string> = {};
  const createdRequests: string[] = [];
  let restoreSettings: () => Promise<void> = async () => undefined;

  const api = () => request(app.getHttpServer());

  /** n notifications for a user, oldest first, one second apart. */
  async function seed(userId: string, n: number, read = false, ageDays = 0) {
    const base = Date.now() - ageDays * 86_400_000 - n * 1000;
    const rows = Array.from({ length: n }, (_, i) => ({
      recipientId: userId,
      type: EVENTS.REQUEST_APPROVED,
      title: `${MARK} #${i}`,
      message: 'test',
      link: '/apply',
      data: { kind: 'direct', mark: MARK },
      dedupeKey: `${MARK}:${userId}:${i}:${read}:${ageDays}`,
      isRead: read,
      createdAt: new Date(base + i * 1000),
    }));
    await prisma.notification.createMany({ data: rows });
  }

  const cleanup = () => prisma.notification.deleteMany({ where: { title: { startsWith: MARK } } });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, { swagger: false });
    await app.init();
    await app.listen(0);
    port = ((app.getHttpServer() as unknown as http.Server).address() as AddressInfo).port;
    restoreSettings = await useDefaultSettings(app);
    prisma = app.get(PrismaService);
    service = app.get(NotificationsService);
    for (const [key, email, password] of [
      ['karan', 'karan@acme.test', 'Employee@123'],
      ['rohan', 'rohan@acme.test', 'Employee@123'],
      ['hr', 'hr@acme.test', 'Hr@12345'],
    ] as const) {
      cookies[key] = await sessionCookie(app, email, password);
      ids[key] = (await prisma.user.findUniqueOrThrow({ where: { email } })).id;
    }
    // Start from a known state for these users' own rows.
    await prisma.notification.updateMany({
      where: { recipientId: { in: [ids.karan, ids.rohan] }, isRead: false },
      data: { isRead: true },
    });
  });

  afterEach(cleanup);

  afterAll(async () => {
    await cleanup();
    await prisma.notification.deleteMany({ where: { requestId: { in: createdRequests } } });
    await prisma.auditLog.deleteMany({ where: { entityId: { in: createdRequests } } });
    await prisma.request.deleteMany({ where: { id: { in: createdRequests } } });
    await restoreSettings();
    await app.close();
  });

  it('requires a session', async () => {
    await api().get('/api/notifications').expect(401);
    await api().get('/api/notifications/unread-count').expect(401);
    await api().post('/api/notifications/read-all').expect(401);
    await api().get('/api/notifications/stream').expect(401);
  });

  it('pages newest first with a cursor, without gaps or repeats', async () => {
    await seed(ids.karan, 25);
    const seen: string[] = [];
    let cursor: string | null = null;
    const sizes: number[] = [];
    do {
      const res = await api()
        .get(`/api/notifications?limit=10${cursor ? `&cursor=${cursor}` : ''}`)
        .set('Cookie', cookies.karan)
        .expect(200);
      const body = res.body as { items: { title: string }[]; nextCursor: string | null };
      sizes.push(body.items.length);
      seen.push(...body.items.map((i) => i.title).filter((t) => t.startsWith(MARK)));
      cursor = body.nextCursor;
    } while (cursor);
    expect(sizes.slice(0, -1).every((size) => size === 10)).toBe(true);
    expect(seen).toEqual(Array.from({ length: 25 }, (_, i) => `${MARK} #${24 - i}`));
  });

  it('counts and filters unread, and validates the query', async () => {
    await seed(ids.karan, 3);
    await seed(ids.karan, 2, true);
    const count = await api().get('/api/notifications/unread-count').set('Cookie', cookies.karan);
    expect(count.body).toEqual({ count: 3 });
    const unread = await api().get('/api/notifications?unread=true').set('Cookie', cookies.karan);
    expect((unread.body.items as { isRead: boolean }[]).every((i) => !i.isRead)).toBe(true);
    expect(unread.body.items).toHaveLength(3);

    for (const bad of ['limit=0', 'limit=51', 'cursor=nope', 'unread=maybe', 'userId=x']) {
      await api().get(`/api/notifications?${bad}`).set('Cookie', cookies.karan).expect(400);
    }
  });

  it("never lets one user read or mark another user's notifications", async () => {
    await seed(ids.rohan, 2);
    const rohanRows = await prisma.notification.findMany({
      where: { recipientId: ids.rohan, title: { startsWith: MARK } },
    });
    const target = rohanRows[0];
    if (!target) throw new Error('seed failed');

    // Karan's list never contains Rohan's rows, even with Rohan's id as the cursor.
    const list = await api()
      .get(`/api/notifications?cursor=${target.id}`)
      .set('Cookie', cookies.karan)
      .expect(200);
    expect((list.body.items as { id: string }[]).some((i) => i.id === target.id)).toBe(false);

    await api()
      .post(`/api/notifications/${target.id}/read`)
      .set('Cookie', cookies.karan)
      .expect(404);
    await api().post('/api/notifications/read-all').set('Cookie', cookies.karan).expect(200);
    const after = await prisma.notification.findUniqueOrThrow({ where: { id: target.id } });
    expect(after.isRead).toBe(false);

    // Rohan may mark his own.
    const own = await api()
      .post(`/api/notifications/${target.id}/read`)
      .set('Cookie', cookies.rohan)
      .expect(200);
    expect(own.body.isRead).toBe(true);
    const stored = await prisma.notification.findUniqueOrThrow({ where: { id: target.id } });
    expect(stored.readAt).not.toBeNull();
  });

  it('mark all read only touches my unread rows', async () => {
    await seed(ids.karan, 4);
    await seed(ids.rohan, 1);
    const res = await api().post('/api/notifications/read-all').set('Cookie', cookies.karan);
    expect(res.body.updated).toBe(4);
    expect(await service.unreadCount(ids.karan)).toBe(0);
    expect(await service.unreadCount(ids.rohan)).toBeGreaterThanOrEqual(1);
  });

  it('the purge job deletes only read notifications past the retention', async () => {
    await seed(ids.karan, 2, true, 120); // read, old -> purged
    await seed(ids.karan, 1, false, 120); // unread, old -> kept
    await seed(ids.karan, 1, true, 10); // read, recent -> kept
    await app.get(MaintenanceProcessor).purge();
    const left = await prisma.notification.findMany({
      where: { recipientId: ids.karan, title: { startsWith: MARK } },
    });
    expect(left).toHaveLength(2);
    expect(left.some((n) => n.isRead && n.createdAt < new Date(Date.now() - 90 * 86_400_000))).toBe(
      false,
    );
    // Running it again is harmless.
    await app.get(MaintenanceProcessor).purge();
  });

  describe('live stream (SSE through Redis pub/sub)', () => {
    beforeAll(async () => {
      if (!(await app.get(RedisService).ping())) {
        throw new Error(
          'Redis is not reachable on REDIS_URL: start Redis / Memurai for these tests',
        );
      }
    });

    it('delivers a new notification to the recipient only, and cleans up on disconnect', async () => {
      const redis = app.get(RedisService);
      const before = redis.subscribedChannelCount();
      const hr = openStream(port, cookies.hr);
      const rohan = openStream(port, cookies.rohan);
      try {
        await hr.waitFor((e) => e.event === 'ready');
        await rohan.waitFor((e) => e.event === 'ready');
        expect(hr.status()).toBe(200);
        expect(hr.headers()?.['content-type']).toContain('text/event-stream');
        expect(hr.headers()?.['x-accel-buffering']).toBe('no');

        let date = new Date(Date.UTC(Y, 1, 1));
        while (date.getUTCDay() !== 1) date = addDays(date, 1);
        const res = await api()
          .post('/api/requests')
          .set('Cookie', cookies.karan)
          .send({ type: 'WFH', startDate: toIsoDate(date), endDate: toIsoDate(date) })
          .expect(201);
        createdRequests.push(res.body.request.id);

        const got = await hr.waitFor((e) => e.event === 'notification');
        expect(got.data).toMatchObject({
          type: EVENTS.REQUEST_SUBMITTED,
          title: 'New WFH request',
          link: `/approvals?status=PENDING&id=${res.body.request.id}`,
        });
        await new Promise((r) => setTimeout(r, 300));
        expect(rohan.events.some((e) => e.event === 'notification')).toBe(false);
      } finally {
        hr.close();
        rohan.close();
      }
      // Both streams' Redis subscriptions are released.
      const until = Date.now() + 3_000;
      while (redis.subscribedChannelCount() > before && Date.now() < until) {
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(redis.subscribedChannelCount()).toBe(before);
    });
  });
});
