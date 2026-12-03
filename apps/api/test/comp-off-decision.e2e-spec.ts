/**
 * Approving or rejecting a comp-off claim tells the employee who made it: an in-app row in the
 * same transaction as the decision, and an email after commit. Removes every claim, notification,
 * email and balance row it creates.
 */
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { EVENTS } from '../src/events/event-names';
import { MailService } from '../src/mail/mail.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { SettingsService } from '../src/settings/settings.service';
import { sessionCookie, useDefaultSettings } from './session';

// Saturdays long ago: weekends under the default rules, and not a date anyone else claims.
const DATES = ['2020-04-04', '2020-04-11', '2020-04-18', '2020-04-25'];
const DECISION_TEMPLATES = ['compoff-approved', 'compoff-rejected'];

describe('Comp-off decision notifications (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let restoreSettings: () => Promise<void> = async () => undefined;
  let rohanId = '';
  let hrName = '';
  let hadBalancesIn2020 = true;
  let rohan: string[] = [];
  let hr: string[] = [];

  const http = () => request(app.getHttpServer());
  const claim = async (workDate: string): Promise<string> => {
    const res = await http()
      .post('/api/comp-off')
      .set('Cookie', rohan)
      .send({ workDate, days: 1, reason: 'Release support' })
      .expect(201);
    return res.body.id as string;
  };
  const approve = (id: string) =>
    http().post(`/api/comp-off/${id}/approve`).set('Cookie', hr).send({ note: 'Thanks!' });
  const reject = (id: string, note = 'Already planned work') =>
    http().post(`/api/comp-off/${id}/reject`).set('Cookie', hr).send({ note });
  const rowsFor = (id: string) =>
    prisma.notification.findMany({
      where: {
        type: { in: [EVENTS.COMPOFF_APPROVED, EVENTS.COMPOFF_REJECTED] },
        dedupeKey: { contains: `:${id}:` },
      },
    });

  /** The listener runs after commit, so wait for the queued email. */
  async function waitForMail(id: string) {
    const until = Date.now() + 8_000;
    for (;;) {
      const rows = await prisma.emailLog.findMany({
        where: {
          template: { in: DECISION_TEMPLATES },
          payload: { path: ['data', 'compOffId'], equals: id },
        },
      });
      if (rows.length > 0 || Date.now() > until) return rows;
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  async function setChannel(event: string, channel: { inApp: boolean; email: boolean }) {
    const settings = app.get(SettingsService);
    const channels = structuredClone(settings.get('notificationChannels')) as Record<
      string,
      { inApp: boolean; email: boolean }
    >;
    channels[event] = channel;
    await prisma.setting.upsert({
      where: { key: 'notificationChannels' },
      create: { key: 'notificationChannels', value: channels },
      update: { value: channels },
    });
    await settings.reload();
  }

  async function cleanup(): Promise<void> {
    const grants = await prisma.compOffGrant.findMany({
      where: { workDate: { in: DATES.map((d) => new Date(`${d}T00:00:00Z`)) } },
      select: { id: true },
    });
    const grantIds = grants.map((g) => g.id);
    // Found by the 2020 work date, so rows of a claim a test already deleted go too.
    await prisma.notification.deleteMany({
      where: {
        type: { in: [EVENTS.COMPOFF_APPROVED, EVENTS.COMPOFF_REJECTED, EVENTS.COMPOFF_SUBMITTED] },
        message: { contains: ' 2020' },
      },
    });
    await prisma.emailLog.deleteMany({
      where: {
        template: { in: [...DECISION_TEMPLATES, 'compoff-submitted'] },
        OR: [
          { payload: { path: ['data', 'workDate'], string_starts_with: '2020-' } },
          ...grantIds.map((id) => ({ payload: { path: ['data', 'compOffId'], equals: id } })),
        ],
      },
    });
    await prisma.balanceAdjustment.deleteMany({
      where: { reason: { startsWith: 'Comp-off approved for 2020-04' } },
    });
    if (!hadBalancesIn2020) {
      // The approvals above created the 2020 balance row; remove only what they created.
      await prisma.leaveBalance.deleteMany({ where: { userId: rohanId, year: 2020 } });
    }
    await prisma.auditLog.deleteMany({
      where: { entityType: 'CompOffGrant', entityId: { in: grantIds } },
    });
    await prisma.compOffGrant.deleteMany({ where: { id: { in: grantIds } } });
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, { swagger: false });
    await app.init();
    restoreSettings = await useDefaultSettings(app);
    prisma = app.get(PrismaService);
    rohanId = (await prisma.user.findUniqueOrThrow({ where: { email: 'rohan@acme.test' } })).id;
    hrName = (await prisma.user.findUniqueOrThrow({ where: { email: 'hr@acme.test' } })).name;
    hadBalancesIn2020 =
      (await prisma.leaveBalance.count({ where: { userId: rohanId, year: 2020 } })) > 0;
    rohan = await sessionCookie(app, 'rohan@acme.test', 'Employee@123');
    hr = await sessionCookie(app, 'hr@acme.test', 'Hr@12345');
    await cleanup();
  });

  afterAll(async () => {
    await cleanup();
    await restoreSettings();
    await app.close();
  });

  it('approving tells the employee only, with the approver and the days added', async () => {
    const id = await claim(DATES[0]);
    await approve(id).expect(200);
    const rows = await rowsFor(id);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      recipientId: rohanId,
      type: EVENTS.COMPOFF_APPROVED,
      title: 'Comp-off approved',
      message: `Your comp-off for work on 4 Apr 2020 was approved by ${hrName}. 1 day added to your leave balance.`,
      link: '/apply?tab=comp-off',
      dedupeKey: `compoff.approved:${id}:${rohanId}`,
      isRead: false,
    });
  });

  it('approving emails the employee from the approver, Reply-To the approver', async () => {
    const id = await claim(DATES[1]);
    await approve(id).expect(200);
    const mails = await waitForMail(id);

    expect(mails).toHaveLength(1);
    expect(mails[0].template).toBe('compoff-approved');
    expect(mails[0].toAddresses).toEqual(['rohan@acme.test']);
    expect(mails[0].subject).toBe('Approved: comp-off, 11 Apr 2020');
    const payload = mails[0].payload as { replyTo: string | null; fromName: string };
    expect(payload.replyTo).toBe('hr@acme.test');
    expect(payload.fromName).toContain(hrName);
    expect(payload.fromName).toContain('via LeaveApp');
  });

  it('rejecting tells the employee with the approver reason, and adds no balance', async () => {
    const id = await claim(DATES[2]);
    const before = await prisma.balanceAdjustment.count({
      where: { reason: { startsWith: 'Comp-off approved for 2020-04-18' } },
    });
    await reject(id, 'Already planned work').expect(200);
    const rows = await rowsFor(id);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      recipientId: rohanId,
      type: EVENTS.COMPOFF_REJECTED,
      title: 'Comp-off rejected',
      message: `Your comp-off for work on 18 Apr 2020 was rejected by ${hrName}: "Already planned work"`,
      link: '/apply?tab=comp-off',
    });
    const mails = await waitForMail(id);
    expect(mails).toHaveLength(1);
    expect(mails[0].template).toBe('compoff-rejected');
    expect(mails[0].toAddresses).toEqual(['rohan@acme.test']);
    expect(mails[0].subject).toBe('Not approved: comp-off, 18 Apr 2020');
    expect(
      await prisma.balanceAdjustment.count({
        where: { reason: { startsWith: 'Comp-off approved for 2020-04-18' } },
      }),
    ).toBe(before);
  });

  it('a refused second decision creates no second notification', async () => {
    const id = await claim(DATES[3]);
    await approve(id).expect(200);
    await approve(id).expect(409);
    await reject(id).expect(409);
    expect(await rowsFor(id)).toHaveLength(1);
  });

  it('nobody is notified when the claim is only submitted or the decision is refused', async () => {
    await prisma.compOffGrant.deleteMany({
      where: { userId: rohanId, workDate: new Date(`${DATES[0]}T00:00:00Z`) },
    });
    const id = await claim(DATES[0]);
    // Only an approver may decide: the employee gets a 403 and no row.
    await http().post(`/api/comp-off/${id}/approve`).set('Cookie', rohan).send({}).expect(403);
    expect(await rowsFor(id)).toHaveLength(0);
  });

  it('with the in-app channel off the decision still succeeds and nothing is written', async () => {
    await setChannel(EVENTS.COMPOFF_REJECTED, { inApp: false, email: true });
    await prisma.compOffGrant.deleteMany({
      where: { userId: rohanId, workDate: new Date(`${DATES[1]}T00:00:00Z`) },
    });
    const id = await claim(DATES[1]);
    await reject(id).expect(200);
    expect(await rowsFor(id)).toHaveLength(0);
    expect(await waitForMail(id)).toHaveLength(1);
  });

  it('a failing email never fails the decision; with the email channel off none is queued', async () => {
    await setChannel(EVENTS.COMPOFF_REJECTED, { inApp: true, email: true });
    await prisma.compOffGrant.deleteMany({
      where: { userId: rohanId, workDate: new Date(`${DATES[2]}T00:00:00Z`) },
    });
    const enqueue = jest
      .spyOn(app.get(MailService), 'enqueue')
      .mockRejectedValueOnce(new Error('mail is down'));
    const failed = await claim(DATES[2]);
    await reject(failed).expect(200);
    await new Promise((r) => setTimeout(r, 500));
    expect(enqueue).toHaveBeenCalled();
    enqueue.mockRestore();
    expect(await rowsFor(failed)).toHaveLength(1);

    await setChannel(EVENTS.COMPOFF_REJECTED, { inApp: true, email: false });
    await prisma.compOffGrant.deleteMany({
      where: { userId: rohanId, workDate: new Date(`${DATES[3]}T00:00:00Z`) },
    });
    const off = await claim(DATES[3]);
    await reject(off).expect(200);
    await new Promise((r) => setTimeout(r, 500));
    expect(await waitForMail(off)).toHaveLength(0);
    expect(await rowsFor(off)).toHaveLength(1);
  }, 30_000);
});
