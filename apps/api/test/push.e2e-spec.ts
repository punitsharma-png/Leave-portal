/**
 * Web Push end to end, against the real database and queue, with the push sender replaced by a
 * recorder (nothing reaches a real push service). Removes every subscription, claim, notification,
 * email and balance row it creates.
 */
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { pushConfig, type PushConfig } from '../src/config/push.config';
import { EVENTS } from '../src/events/event-names';
import { PrismaService } from '../src/prisma/prisma.service';
import type { PushPayload } from '../src/push/push-payload';
import {
  PUSH_SENDER,
  type PushSender,
  type PushSendOptions,
  type PushSendResult,
  type PushTarget,
} from '../src/push/push-sender';
import { SettingsService } from '../src/settings/settings.service';
import { sessionCookie, useDefaultSettings } from './session';

const FCM = 'https://fcm.googleapis.com/fcm/send/e2e-push-';
// Saturdays long ago: weekends under the default rules, and not a date anyone else claims.
const DATES = ['2020-05-02', '2020-05-09', '2020-05-16'];
const CONFIG: PushConfig = {
  enabled: true,
  publicKey: 'BE2eTestPublicKey',
  privateKey: 'e2e-private',
  subject: 'mailto:admin@example.com',
};

interface Sent {
  endpoint: string;
  payload: PushPayload;
  urgency: PushSendOptions['urgency'];
}

/** Records what would be sent; endpoints in `gone` answer like an unsubscribed device. */
class RecordingSender implements PushSender {
  readonly sent: Sent[] = [];
  readonly gone = new Set<string>();
  send(target: PushTarget, payload: string, options: PushSendOptions): Promise<PushSendResult> {
    if (this.gone.has(target.endpoint)) {
      return Promise.resolve({
        ok: false,
        gone: true,
        retryable: false,
        status: 410,
        error: '410',
      });
    }
    this.sent.push({
      endpoint: target.endpoint,
      payload: JSON.parse(payload) as PushPayload,
      urgency: options.urgency,
    });
    return Promise.resolve({ ok: true });
  }
}

const keys = {
  p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
  auth: 'tBHItJI5svbpez7KI4CCXg',
};

describe('Push notifications (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const sender = new RecordingSender();
  let restoreSettings: () => Promise<void> = async () => undefined;
  const cookies: Record<'rohan' | 'hr' | 'admin', string[]> = { rohan: [], hr: [], admin: [] };
  let rohanId = '';
  let hadBalancesIn2020 = true;

  const http = () => request(app.getHttpServer());
  const subscribe = (cookie: string[], name: string) =>
    http()
      .post('/api/push/subscriptions')
      .set('Cookie', cookie)
      .send({ endpoint: `${FCM}${name}`, expirationTime: null, keys });
  const claim = async (workDate: string): Promise<string> =>
    (
      await http()
        .post('/api/comp-off')
        .set('Cookie', cookies.rohan)
        .send({ workDate, days: 1, reason: 'Release support' })
        .expect(201)
    ).body.id as string;
  const sentTo = (name: string) => sender.sent.filter((s) => s.endpoint === `${FCM}${name}`);

  /** Pushes go through the queue after commit: wait for them. */
  async function waitFor(check: () => boolean, ms = 10_000): Promise<void> {
    const until = Date.now() + ms;
    while (!check()) {
      if (Date.now() > until) return;
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  async function cleanup(): Promise<void> {
    await prisma.pushSubscription.deleteMany({ where: { endpoint: { startsWith: FCM } } });
    const grants = await prisma.compOffGrant.findMany({
      where: { workDate: { in: DATES.map((d) => new Date(`${d}T00:00:00Z`)) } },
      select: { id: true },
    });
    const grantIds = grants.map((g) => g.id);
    await prisma.notification.deleteMany({
      where: { type: { startsWith: 'compoff.' }, message: { contains: ' 2020' } },
    });
    await prisma.emailLog.deleteMany({
      where: {
        template: { startsWith: 'compoff' },
        payload: { path: ['data', 'workDate'], string_starts_with: '2020-' },
      },
    });
    await prisma.balanceAdjustment.deleteMany({
      where: { reason: { startsWith: 'Comp-off approved for 2020-05' } },
    });
    if (!hadBalancesIn2020) {
      await prisma.leaveBalance.deleteMany({ where: { userId: rohanId, year: 2020 } });
    }
    await prisma.auditLog.deleteMany({
      where: { entityType: 'CompOffGrant', entityId: { in: grantIds } },
    });
    await prisma.compOffGrant.deleteMany({ where: { id: { in: grantIds } } });
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(pushConfig.KEY)
      .useValue(CONFIG)
      .overrideProvider(PUSH_SENDER)
      .useValue(sender)
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app, { swagger: false });
    await app.init();
    restoreSettings = await useDefaultSettings(app);
    prisma = app.get(PrismaService);
    rohanId = (await prisma.user.findUniqueOrThrow({ where: { email: 'rohan@acme.test' } })).id;
    hadBalancesIn2020 =
      (await prisma.leaveBalance.count({ where: { userId: rohanId, year: 2020 } })) > 0;
    await cleanup();
    cookies.rohan = await sessionCookie(app, 'rohan@acme.test', 'Employee@123');
    cookies.hr = await sessionCookie(app, 'hr@acme.test', 'Hr@12345');
    cookies.admin = await sessionCookie(app, 'admin@acme.test', 'Admin@123');
  });

  afterAll(async () => {
    await cleanup();
    await restoreSettings();
    await app.close();
  });

  it('needs a session, and gives the public key', async () => {
    await http().get('/api/push/public-key').expect(401);
    await http()
      .post('/api/push/subscriptions')
      .send({ endpoint: `${FCM}x`, keys })
      .expect(401);
    const res = await http().get('/api/push/public-key').set('Cookie', cookies.rohan).expect(200);
    expect(res.body).toEqual({ publicKey: 'BE2eTestPublicKey' });
  });

  it('saves a device for the caller, and refuses anything that is not a push service', async () => {
    await subscribe(cookies.rohan, 'rohan').expect(204);
    const row = await prisma.pushSubscription.findUniqueOrThrow({
      where: { endpoint: `${FCM}rohan` },
    });
    expect(row.userId).toBe(rohanId);
    expect(row.p256dh).toBe(keys.p256dh);

    for (const endpoint of [
      'https://169.254.169.254/latest',
      'http://fcm.googleapis.com/x',
      'nope',
    ]) {
      await http()
        .post('/api/push/subscriptions')
        .set('Cookie', cookies.rohan)
        .send({ endpoint, keys })
        .expect(400);
    }
    await http()
      .post('/api/push/subscriptions')
      .set('Cookie', cookies.rohan)
      .send({ endpoint: `${FCM}y`, keys: { p256dh: 'not base64 !', auth: 'x' } })
      .expect(400);
  });

  it('a device used by another account moves to that account; nobody removes someone else’s', async () => {
    await subscribe(cookies.hr, 'shared').expect(204);
    await subscribe(cookies.admin, 'shared').expect(204);
    const admin = await prisma.user.findUniqueOrThrow({ where: { email: 'admin@acme.test' } });
    expect(
      (await prisma.pushSubscription.findUniqueOrThrow({ where: { endpoint: `${FCM}shared` } }))
        .userId,
    ).toBe(admin.id);

    // HR no longer owns it: the delete does nothing
    await http()
      .delete('/api/push/subscriptions')
      .set('Cookie', cookies.hr)
      .send({ endpoint: `${FCM}shared` })
      .expect(204);
    expect(await prisma.pushSubscription.count({ where: { endpoint: `${FCM}shared` } })).toBe(1);
    await http()
      .delete('/api/push/subscriptions')
      .set('Cookie', cookies.admin)
      .send({ endpoint: `${FCM}shared` })
      .expect(204);
    expect(await prisma.pushSubscription.count({ where: { endpoint: `${FCM}shared` } })).toBe(0);
  });

  it('a comp-off claim pushes to HR and Admin; the decision pushes to the employee only', async () => {
    await subscribe(cookies.rohan, 'rohan').expect(204);
    await subscribe(cookies.hr, 'hr').expect(204);
    await subscribe(cookies.admin, 'admin').expect(204);
    sender.sent.length = 0;

    const id = await claim(DATES[0]);
    await waitFor(() => sentTo('hr').length > 0 && sentTo('admin').length > 0);
    for (const who of ['hr', 'admin']) {
      expect(sentTo(who)).toHaveLength(1);
      expect(sentTo(who)[0].payload).toMatchObject({
        title: 'Comp-off request',
        body: 'Rohan Verma has a comp-off request for work on 2 May 2020',
        url: `/approvals?section=comp-off&id=${id}`,
        type: EVENTS.COMPOFF_SUBMITTED,
      });
      expect(sentTo(who)[0].urgency).toBe('high');
    }
    expect(sentTo('rohan')).toHaveLength(0);

    await http()
      .post(`/api/comp-off/${id}/approve`)
      .set('Cookie', cookies.hr)
      .send({ note: 'Thanks!' })
      .expect(200);
    await waitFor(() => sentTo('rohan').length > 0);
    expect(sentTo('rohan')).toHaveLength(1);
    expect(sentTo('rohan')[0].payload).toMatchObject({
      title: 'Comp-off approved',
      url: '/apply?tab=comp-off',
      type: EVENTS.COMPOFF_APPROVED,
    });
    expect(sentTo('rohan')[0].payload.unread).toBeGreaterThan(0);
    // the approver gets nothing for their own decision
    await new Promise((r) => setTimeout(r, 500));
    expect(sentTo('hr')).toHaveLength(1);
  });

  it('respects the Push switch of an event', async () => {
    const settings = app.get(SettingsService);
    const channels = structuredClone(settings.get('notificationChannels')) as Record<
      string,
      { inApp: boolean; email: boolean; push: boolean }
    >;
    channels[EVENTS.COMPOFF_REJECTED] = { inApp: true, email: true, push: false };
    await prisma.setting.upsert({
      where: { key: 'notificationChannels' },
      create: { key: 'notificationChannels', value: channels },
      update: { value: channels },
    });
    await settings.reload();
    sender.sent.length = 0;

    const id = await claim(DATES[1]);
    await http()
      .post(`/api/comp-off/${id}/reject`)
      .set('Cookie', cookies.hr)
      .send({ note: 'Not this time' })
      .expect(200);
    await new Promise((r) => setTimeout(r, 1500));
    expect(sentTo('rohan')).toHaveLength(0);
    // the in-app row is still there
    expect(
      await prisma.notification.count({
        where: { recipientId: rohanId, type: EVENTS.COMPOFF_REJECTED, dedupeKey: { contains: id } },
      }),
    ).toBe(1);
  });

  it('removes a device the push service reports as gone', async () => {
    sender.gone.add(`${FCM}hr`);
    await claim(DATES[2]);
    await waitFor(() =>
      sender.sent.some((s) => s.endpoint === `${FCM}admin` && s.payload.body.includes('16 May')),
    );
    await waitFor(() => false, 1000); // let the HR job finish too
    expect(await prisma.pushSubscription.count({ where: { endpoint: `${FCM}hr` } })).toBe(0);
    expect(await prisma.pushSubscription.count({ where: { endpoint: `${FCM}admin` } })).toBe(1);
  });
});
