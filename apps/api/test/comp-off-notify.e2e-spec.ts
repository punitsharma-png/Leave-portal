/**
 * Comp-off submission notifies the people who decide it, in the same transaction as the claim.
 * Removes every claim and notification it creates.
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
const DATES = ['2020-03-07', '2020-03-14', '2020-03-21', '2020-03-28'];
const PASSWORD = 'Employee@123';

describe('Comp-off notifications (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let restoreSettings: () => Promise<void> = async () => undefined;
  const ids: Record<'rohan' | 'priya' | 'hr' | 'admin', string> = {
    rohan: '',
    priya: '',
    hr: '',
    admin: '',
  };

  const http = () => request(app.getHttpServer());
  const claim = (cookie: string[], workDate: string) =>
    http()
      .post('/api/comp-off')
      .set('Cookie', cookie)
      .send({ workDate, days: 1, reason: 'Release support' });
  const rowsFor = (grantId: string) =>
    prisma.notification.findMany({
      where: {
        type: EVENTS.COMPOFF_SUBMITTED,
        dedupeKey: { startsWith: `compoff.submitted:${grantId}:` },
      },
    });

  /** The listener runs after commit, so wait for the queued email. */
  async function waitForMail(grantId: string) {
    const until = Date.now() + 8_000;
    for (;;) {
      const rows = await prisma.emailLog.findMany({
        where: {
          template: 'compoff-submitted',
          payload: { path: ['data', 'compOffId'], equals: grantId },
        },
      });
      if (rows.length > 0 || Date.now() > until) return rows;
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  async function cleanup(): Promise<void> {
    const grants = await prisma.compOffGrant.findMany({
      where: { workDate: { in: DATES.map((d) => new Date(`${d}T00:00:00Z`)) } },
      select: { id: true },
    });
    const grantIds = grants.map((g) => g.id);
    for (const id of grantIds) {
      await prisma.emailLog.deleteMany({
        where: {
          template: 'compoff-submitted',
          payload: { path: ['data', 'compOffId'], equals: id },
        },
      });
      await prisma.notification.deleteMany({
        where: { dedupeKey: { startsWith: `compoff.submitted:${id}:` } },
      });
    }
    // Tests delete a claim to re-claim the same date, which orphans its rows: the notifications and
    // emails of a test claim are found by the 2020 work date instead (no real claim is that old).
    await prisma.notification.deleteMany({
      where: { type: 'compoff.submitted', message: { contains: ' 2020' } },
    });
    await prisma.emailLog.deleteMany({
      where: {
        template: 'compoff-submitted',
        payload: { path: ['data', 'workDate'], string_starts_with: '2020-' },
      },
    });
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
    const id = async (email: string) =>
      (await prisma.user.findUniqueOrThrow({ where: { email } })).id;
    ids.rohan = await id('rohan@acme.test');
    ids.priya = await id('priya@acme.test');
    ids.hr = await id('hr@acme.test');
    ids.admin = await id('admin@acme.test');
    await cleanup();
  });

  afterAll(async () => {
    await prisma.user.update({ where: { id: ids.hr }, data: { isActive: true } });
    await cleanup();
    await restoreSettings();
    await app.close();
  });

  it('tells every active HR and Admin, and never the employee', async () => {
    const rohan = await sessionCookie(app, 'rohan@acme.test', PASSWORD);
    const res = await claim(rohan, DATES[0]).expect(201);
    const rows = await rowsFor(res.body.id as string);

    expect(rows.map((r) => r.recipientId).sort()).toEqual([ids.hr, ids.admin].sort());
    for (const row of rows) {
      expect(row.title).toBe('Comp-off request');
      expect(row.message).toBe('Rohan Verma has a comp-off request for work on 7 Mar 2020');
      expect(row.link).toBe(`/approvals?section=comp-off&id=${res.body.id as string}`);
      expect(row.dedupeKey).toBe(`compoff.submitted:${res.body.id as string}:${row.recipientId}`);
      expect(row.isRead).toBe(false);
    }
    expect(rows.some((r) => r.recipientId === ids.rohan)).toBe(false);
  });

  it("an HR person's own claim (from the linked account) goes to Admin only", async () => {
    const priya = await sessionCookie(app, 'priya@acme.test', PASSWORD);
    const res = await claim(priya, DATES[1]).expect(201);
    const rows = await rowsFor(res.body.id as string);
    expect(rows.map((r) => r.recipientId)).toEqual([ids.admin]);
  });

  it('skips an inactive approver', async () => {
    await prisma.user.update({ where: { id: ids.hr }, data: { isActive: false } });
    const rohan = await sessionCookie(app, 'rohan@acme.test', PASSWORD);
    const res = await claim(rohan, DATES[2]).expect(201);
    const rows = await rowsFor(res.body.id as string);
    expect(rows.map((r) => r.recipientId)).toEqual([ids.admin]);
    await prisma.user.update({ where: { id: ids.hr }, data: { isActive: true } });
  });

  it('queues one email to the approvers, from the employee, Reply-To the employee', async () => {
    await prisma.compOffGrant.deleteMany({
      where: { userId: ids.rohan, workDate: new Date(`${DATES[0]}T00:00:00Z`) },
    });
    const rohan = await sessionCookie(app, 'rohan@acme.test', PASSWORD);
    const res = await claim(rohan, DATES[0]).expect(201);
    const mails = await waitForMail(res.body.id as string);
    expect(mails).toHaveLength(1);
    const mail = mails[0];
    expect([...mail.toAddresses].sort()).toEqual(['admin@acme.test', 'hr@acme.test']);
    expect(mail.toAddresses).not.toContain('rohan@acme.test');
    expect(mail.subject).toBe('Comp-off request: Rohan, 7 Mar 2020');
    const payload = mail.payload as { replyTo: string | null; fromName: string };
    expect(payload.replyTo).toBe('rohan@acme.test');
    expect(payload.fromName).toBe('Rohan Verma via LeaveApp');
  });

  it('an HR person own claim is emailed to Admin only', async () => {
    await prisma.compOffGrant.deleteMany({
      where: { userId: ids.priya, workDate: new Date(`${DATES[1]}T00:00:00Z`) },
    });
    const priya = await sessionCookie(app, 'priya@acme.test', PASSWORD);
    const res = await claim(priya, DATES[1]).expect(201);
    const mails = await waitForMail(res.body.id as string);
    expect(mails.flatMap((m) => m.toAddresses)).toEqual(['admin@acme.test']);
  });

  it('a refused duplicate claim creates no second set of notifications', async () => {
    const rohan = await sessionCookie(app, 'rohan@acme.test', PASSWORD);
    const first = await claim(rohan, DATES[3]).expect(201);
    await claim(rohan, DATES[3]).expect(409);
    expect(await rowsFor(first.body.id as string)).toHaveLength(2);
    expect(
      await prisma.notification.count({
        where: {
          type: EVENTS.COMPOFF_SUBMITTED,
          dedupeKey: { contains: `:${first.body.id as string}:` },
        },
      }),
    ).toBe(2);
  });

  it('with the in-app channel off the claim still succeeds and nothing is written', async () => {
    const settings = app.get(SettingsService);
    const channels = structuredClone(settings.get('notificationChannels')) as Record<
      string,
      { inApp: boolean; email: boolean }
    >;
    channels[EVENTS.COMPOFF_SUBMITTED].inApp = false;
    await prisma.setting.upsert({
      where: { key: 'notificationChannels' },
      create: { key: 'notificationChannels', value: channels },
      update: { value: channels },
    });
    await settings.reload();

    const rohan = await sessionCookie(app, 'rohan@acme.test', PASSWORD);
    await prisma.compOffGrant.deleteMany({
      where: { userId: ids.rohan, workDate: new Date(`${DATES[0]}T00:00:00Z`) },
    });
    const res = await claim(rohan, DATES[0]).expect(201);
    expect(await rowsFor(res.body.id as string)).toHaveLength(0);
  });

  it('a failing email never fails the claim, and the email channel can be switched off', async () => {
    const settings = app.get(SettingsService);
    const setChannel = async (email: boolean) => {
      const channels = structuredClone(settings.get('notificationChannels')) as Record<
        string,
        { inApp: boolean; email: boolean }
      >;
      channels[EVENTS.COMPOFF_SUBMITTED] = { inApp: true, email };
      await prisma.setting.upsert({
        where: { key: 'notificationChannels' },
        create: { key: 'notificationChannels', value: channels },
        update: { value: channels },
      });
      await settings.reload();
    };
    const rohan = await sessionCookie(app, 'rohan@acme.test', PASSWORD);
    const reset = () =>
      prisma.compOffGrant.deleteMany({
        where: { userId: ids.rohan, workDate: new Date(`${DATES[0]}T00:00:00Z`) },
      });

    await setChannel(true);
    await reset();
    const enqueue = jest
      .spyOn(app.get(MailService), 'enqueue')
      .mockRejectedValueOnce(new Error('mail is down'));
    const failed = await claim(rohan, DATES[0]).expect(201);
    await new Promise((r) => setTimeout(r, 500));
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(await rowsFor(failed.body.id as string)).toHaveLength(2);
    enqueue.mockRestore();

    await setChannel(false);
    await reset();
    const off = await claim(rohan, DATES[0]).expect(201);
    await new Promise((r) => setTimeout(r, 500));
    expect(await waitForMail(off.body.id as string)).toHaveLength(0);
  }, 30_000);
});
