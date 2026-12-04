import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import type { Notification, PushSubscription } from '@prisma/client';
import type { Queue } from 'bullmq';
import type { PushConfig } from '../config/push.config';
import type { QueueConfig } from '../config/queue.config';
import type { PrismaService } from '../prisma/prisma.service';
import type { SettingsService } from '../settings/settings.service';
import type { PushSender, PushSendResult } from './push-sender';
import { type PushJobData, PushService } from './push.service';

const CONFIG: PushConfig = {
  enabled: true,
  publicKey: 'BPublicKey',
  privateKey: 'private',
  subject: 'mailto:admin@example.com',
};
const FCM = 'https://fcm.googleapis.com/fcm/send/device-';

function row(id: string, recipientId: string, over: Partial<Notification> = {}): Notification {
  return {
    id,
    recipientId,
    requestId: null,
    planId: null,
    type: 'request.approved',
    title: 'Leave approved',
    message: 'Your leave was approved.',
    link: '/apply',
    data: { kind: 'direct' },
    isRead: false,
    readAt: null,
    dedupeKey: null,
    createdAt: new Date('2026-12-04T10:00:00Z'),
    ...over,
  };
}

function device(id: string, userId = 'u1'): PushSubscription {
  return {
    id,
    userId,
    endpoint: `${FCM}${id}`,
    p256dh: 'key',
    auth: 'auth',
    userAgent: null,
    createdAt: new Date(),
    lastSuccessAt: null,
  };
}

function setup(
  opts: {
    config?: PushConfig;
    pushOff?: string[];
    devicesFor?: string[];
    notification?:
      | (Notification & { recipient: { isActive: boolean; pushSubscriptions: PushSubscription[] } })
      | null;
    results?: PushSendResult[];
    queueFails?: boolean;
  } = {},
) {
  const prisma = {
    pushSubscription: {
      upsert: jest.fn().mockResolvedValue({}),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      findMany: jest
        .fn()
        .mockResolvedValue((opts.devicesFor ?? ['u1']).map((userId) => ({ userId }))),
    },
    notification: {
      findUnique: jest.fn().mockResolvedValue(opts.notification ?? null),
      count: jest.fn().mockResolvedValue(4),
    },
  };
  const channels = new Proxy(
    {},
    {
      get: (_t, key: string) => ({
        inApp: true,
        email: true,
        push: !(opts.pushOff ?? []).includes(key),
      }),
    },
  );
  const settings = { get: () => channels };
  const results = [...(opts.results ?? [])];
  const sender: PushSender & { send: jest.Mock } = {
    send: jest.fn((): Promise<PushSendResult> => Promise.resolve(results.shift() ?? { ok: true })),
  };
  const queue = {
    addBulk: opts.queueFails
      ? jest.fn().mockRejectedValue(new Error('redis down'))
      : jest.fn().mockResolvedValue([]),
  };
  const queueSettings: QueueConfig = { prefix: 'test', runWorkers: true };
  const service = new PushService(
    prisma as unknown as PrismaService,
    settings as unknown as SettingsService,
    opts.config ?? CONFIG,
    sender,
    queue as unknown as Queue<PushJobData>,
    queueSettings,
  );
  return { service, prisma, sender, queue };
}

describe('PushService.subscribe / unsubscribe', () => {
  it('saves a device by endpoint, moving it to the caller if someone else had it', async () => {
    const { service, prisma } = setup();
    await service.subscribe('u1', { endpoint: `${FCM}a`, p256dh: 'k', auth: 'a' }, 'Chrome');
    expect(prisma.pushSubscription.upsert).toHaveBeenCalledWith({
      where: { endpoint: `${FCM}a` },
      create: { userId: 'u1', p256dh: 'k', auth: 'a', userAgent: 'Chrome', endpoint: `${FCM}a` },
      update: { userId: 'u1', p256dh: 'k', auth: 'a', userAgent: 'Chrome' },
    });
  });

  it('refuses an address that is not a browser push service, and refuses when push is off', async () => {
    await expect(
      setup().service.subscribe(
        'u1',
        { endpoint: 'https://10.0.0.5/hook', p256dh: 'k', auth: 'a' },
        null,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      setup({ config: { ...CONFIG, enabled: false } }).service.subscribe(
        'u1',
        { endpoint: `${FCM}a`, p256dh: 'k', auth: 'a' },
        null,
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('removes only the caller own device', async () => {
    const { service, prisma } = setup();
    await service.unsubscribe('u1', `${FCM}a`);
    expect(prisma.pushSubscription.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'u1', endpoint: `${FCM}a` },
    });
  });

  it('gives the public key only when push is set up', () => {
    expect(setup().service.publicKey).toBe('BPublicKey');
    expect(setup({ config: { ...CONFIG, enabled: false } }).service.publicKey).toBeNull();
  });
});

describe('PushService.deliver', () => {
  it('queues one job per row, with the notification id as job id, for users with a device', async () => {
    const { service, queue } = setup({ devicesFor: ['u1'] });
    await service.deliver([row('n1', 'u1'), row('n2', 'u2')]);
    expect(queue.addBulk).toHaveBeenCalledWith([
      { name: 'push-send', data: { notificationId: 'n1' }, opts: { jobId: 'push:n1' } },
    ]);
  });

  it('skips events whose Push switch is off, and does nothing when push is not set up', async () => {
    const off = setup({ pushOff: ['request.approved'] });
    await off.service.deliver([row('n1', 'u1')]);
    expect(off.queue.addBulk).not.toHaveBeenCalled();

    const disabled = setup({ config: { ...CONFIG, enabled: false } });
    await disabled.service.deliver([row('n1', 'u1')]);
    expect(disabled.prisma.pushSubscription.findMany).not.toHaveBeenCalled();
  });

  it('sends inline when the queue is unavailable, and never throws', async () => {
    const { service, prisma } = setup({ queueFails: true });
    await expect(service.deliver([row('n1', 'u1')])).resolves.toBeUndefined();
    expect(prisma.notification.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'n1' } }),
    );
  });
});

describe('PushService.send', () => {
  const withDevices = (
    devices: PushSubscription[],
    over: Partial<Notification> = {},
    isActive = true,
  ) => ({
    ...row('n1', 'u1', over),
    recipient: { isActive, pushSubscriptions: devices },
  });

  it('sends the full text to every device, with the unread count, and records success', async () => {
    const { service, sender, prisma } = setup({
      notification: withDevices([device('a'), device('b')]),
    });
    expect(await service.send('n1')).toEqual({ sent: 2, removed: 0 });
    expect(sender.send).toHaveBeenCalledTimes(2);
    const [target, payload, options] = sender.send.mock.calls[0] as [
      { endpoint: string },
      string,
      { urgency: string; ttlSeconds: number },
    ];
    expect(target.endpoint).toBe(`${FCM}a`);
    expect(JSON.parse(payload)).toMatchObject({
      title: 'Leave approved',
      body: 'Your leave was approved.',
      url: '/apply',
      tag: 'n1',
      unread: 4,
    });
    expect(options).toEqual({ urgency: 'high', ttlSeconds: 86_400 });
    expect(prisma.pushSubscription.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['a', 'b'] } },
      data: { lastSuccessAt: expect.any(Date) },
    });
  });

  it('announcements go with normal urgency', async () => {
    const { service, sender } = setup({
      notification: withDevices([device('a')], { data: { kind: 'announcement' } }),
    });
    await service.send('n1');
    expect((sender.send.mock.calls[0] as unknown[])[2]).toMatchObject({ urgency: 'normal' });
  });

  it('deletes devices the push service reports as gone', async () => {
    const { service, prisma } = setup({
      notification: withDevices([device('a'), device('b')]),
      results: [
        { ok: false, gone: true, retryable: false, status: 410, error: '410 Gone' },
        { ok: true },
      ],
    });
    expect(await service.send('n1')).toEqual({ sent: 1, removed: 1 });
    expect(prisma.pushSubscription.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: ['a'] } },
    });
  });

  it('throws for a retry only when every device failed for a temporary reason', async () => {
    const down: PushSendResult = {
      ok: false,
      gone: false,
      retryable: true,
      status: 503,
      error: '503',
    };
    await expect(
      setup({ notification: withDevices([device('a')]), results: [down] }).service.send('n1'),
    ).rejects.toThrow('Push to 1 device(s) failed');
    // one device got it: no retry, so it is never sent twice
    await expect(
      setup({
        notification: withDevices([device('a'), device('b')]),
        results: [down, { ok: true }],
      }).service.send('n1'),
    ).resolves.toEqual({ sent: 1, removed: 0 });
  });

  it('skips a read notification, an inactive user, a switched-off event and no devices', async () => {
    expect(
      (
        await setup({ notification: withDevices([device('a')], { isRead: true }) }).service.send(
          'n1',
        )
      ).skipped,
    ).toBe('already read in the app');
    expect(
      (await setup({ notification: withDevices([device('a')], {}, false) }).service.send('n1'))
        .skipped,
    ).toBe('recipient inactive');
    expect(
      (
        await setup({
          notification: withDevices([device('a')]),
          pushOff: ['request.approved'],
        }).service.send('n1')
      ).skipped,
    ).toBe('push is off for this event');
    expect((await setup({ notification: withDevices([]) }).service.send('n1')).skipped).toBe(
      'no devices',
    );
    expect((await setup({ notification: null }).service.send('n1')).skipped).toBe(
      'notification deleted',
    );
  });
});
