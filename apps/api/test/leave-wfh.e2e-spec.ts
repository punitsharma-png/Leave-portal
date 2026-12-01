/**
 * Leave types (Unpaid), the WFH monthly limit and the year-end rollover, against the seeded DB.
 * Requests use Karan two years ahead; the rollover test snapshots and restores what it changes.
 */
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { addDays, toIsoDate } from '../src/common/dates';
import { PrismaService } from '../src/prisma/prisma.service';
import { sessionCookie, useDefaultSettings } from './session';

const Y = new Date().getUTCFullYear() + 2;

/** First Monday of a month of year Y. */
function monday(month: number, year = Y): Date {
  let date = new Date(Date.UTC(year, month - 1, 1));
  while (date.getUTCDay() !== 1) date = addDays(date, 1);
  return date;
}
const iso = (date: Date): string => toIsoDate(date);

describe('Leave types, WFH limit and rollover (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const cookies: Record<string, string[]> = {};
  let karanId = '';
  let unpaidId = 0;
  let casualId = 0;
  const created: string[] = [];
  const startedAt = new Date();

  const http = () => request(app.getHttpServer());
  const submit = async (body: Record<string, unknown>, expected = 201) => {
    const res = await http().post('/api/requests').set('Cookie', cookies.karan).send(body);
    expect(res.status).toBe(expected);
    if (res.status === 201) created.push(res.body.request.id);
    return res;
  };
  const setSetting = (key: string, value: unknown) =>
    http().patch(`/api/settings/${key}`).set('Cookie', cookies.admin).send({ value }).expect(200);
  const flagOf = async (id: string) =>
    (await prisma.request.findUniqueOrThrow({ where: { id } })).exceedsWfhLimit;

  let restoreSettings: () => Promise<void> = async () => undefined;
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, { swagger: false });
    await app.init();
    restoreSettings = await useDefaultSettings(app);
    prisma = app.get(PrismaService);
    cookies.karan = await sessionCookie(app, 'karan@acme.test', 'Employee@123');
    cookies.hr = await sessionCookie(app, 'hr@acme.test', 'Hr@12345');
    cookies.admin = await sessionCookie(app, 'admin@acme.test', 'Admin@123');
    karanId = (await prisma.user.findUniqueOrThrow({ where: { email: 'karan@acme.test' } })).id;
    unpaidId = (await prisma.leaveType.findUniqueOrThrow({ where: { name: 'Unpaid' } })).id;
    casualId = (await prisma.leaveType.findUniqueOrThrow({ where: { name: 'Casual' } })).id;
  });

  afterAll(async () => {
    await setSetting('wfhLimitMode', 'WARN');
    await setSetting('wfhMonthlyLimit', 2);
    await prisma.approval.deleteMany({ where: { requestId: { in: created } } });
    await prisma.auditLog.deleteMany({ where: { entityId: { in: created } } });
    await prisma.request.deleteMany({ where: { id: { in: created } } });
    await prisma.leaveBalance.deleteMany({ where: { userId: karanId, year: { in: [Y, Y + 1] } } });
    await prisma.leaveType.deleteMany({ where: { name: { startsWith: 'E2E' } } });
    await prisma.auditLog.deleteMany({
      where: {
        createdAt: { gte: startedAt },
        action: { in: ['setting.updated', 'leaveType.created', 'balances.rollover'] },
      },
    });
    await restoreSettings();
    await app.close();
  });

  describe('leave types', () => {
    it('lists Sick 10, Casual 10 and Unpaid without a balance', async () => {
      const res = await http().get('/api/leave-types').set('Cookie', cookies.karan).expect(200);
      expect(res.body).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: 'Sick',
            defaultDays: 10,
            hasBalance: true,
            isPaid: true,
          }),
          expect.objectContaining({ name: 'Casual', defaultDays: 10, hasBalance: true }),
          expect.objectContaining({
            name: 'Unpaid',
            defaultDays: 0,
            hasBalance: false,
            isPaid: false,
          }),
        ]),
      );
      expect(res.body.some((t: { name: string }) => t.name === 'Paid')).toBe(false);
    });

    it('a type without a balance has no quota; the carry-forward target cannot be deactivated', async () => {
      await http()
        .post('/api/leave-types')
        .set('Cookie', cookies.admin)
        .send({ name: 'E2E Bad', defaultDays: 3, hasBalance: false })
        .expect(400);
      const ok = await http()
        .post('/api/leave-types')
        .set('Cookie', cookies.admin)
        .send({ name: 'E2E Sabbatical', defaultDays: 0, hasBalance: false, isPaid: false })
        .expect(201);
      expect(await prisma.leaveBalance.count({ where: { leaveTypeId: ok.body.id } })).toBe(0);
      const target = await http()
        .patch(`/api/leave-types/${casualId}`)
        .set('Cookie', cookies.admin)
        .send({ isActive: false })
        .expect(409);
      expect(target.body.message).toMatch(/carried-forward days/);
    });
  });

  describe('Unpaid never touches balances', () => {
    it('submit, approve and reverse leave every balance unchanged', async () => {
      const snapshot = async () =>
        (await prisma.leaveBalance.findMany({ where: { userId: karanId } }))
          .map((b) => `${b.leaveTypeId}:${b.year}:${b.used}:${b.pending}`)
          .sort();
      const before = await snapshot();
      const mon = monday(2);
      const body = {
        type: 'LEAVE',
        leaveTypeId: unpaidId,
        startDate: iso(mon),
        endDate: iso(addDays(mon, 4)),
      };
      const preview = await http()
        .post('/api/requests/preview')
        .set('Cookie', cookies.karan)
        .send(body)
        .expect(200);
      expect(preview.body).toMatchObject({
        totalDays: 5,
        balance: [],
        overBalance: false,
        canSubmit: true,
        leaveType: { name: 'Unpaid', hasBalance: false, isPaid: false },
      });

      const res = await submit(body);
      expect(res.body.request).toMatchObject({ overBalance: false, totalDays: 5 });
      expect(await snapshot()).toEqual(before);
      await http()
        .post(`/api/approvals/${res.body.request.id}/approve`)
        .set('Cookie', cookies.hr)
        .send({})
        .expect(200);
      expect(await snapshot()).toEqual(before);
      await http()
        .post(`/api/approvals/${res.body.request.id}/reverse`)
        .set('Cookie', cookies.hr)
        .send({ comment: 'Back early' })
        .expect(200);
      expect(await snapshot()).toEqual(before);
      expect(await prisma.leaveBalance.count({ where: { leaveTypeId: unpaidId } })).toBe(0);
    });

    it('WFH never touches balances either', async () => {
      const before = await prisma.leaveBalance.findMany({ where: { userId: karanId } });
      const mon = monday(11);
      await submit({ type: 'WFH', startDate: iso(mon), endDate: iso(mon) });
      expect(await prisma.leaveBalance.findMany({ where: { userId: karanId } })).toEqual(before);
    });
  });

  describe('WFH monthly limit', () => {
    const month = 3; // March of year Y: Karan has nothing there
    const day = (n: number) => iso(addDays(monday(month), n)); // Mon..Fri of the first week

    it('WARN: the 3rd day warns the employee, is flagged, still goes to approval', async () => {
      const first = await submit({ type: 'WFH', startDate: day(0), endDate: day(0) });
      const second = await submit({ type: 'WFH', startDate: day(1), endDate: day(1) });
      expect(first.body.issues).toEqual([]);
      expect(second.body.request.exceedsWfhLimit).toBe(false);

      const preview = await http()
        .post('/api/requests/preview')
        .set('Cookie', cookies.karan)
        .send({ type: 'WFH', startDate: day(2), endDate: day(2) })
        .expect(200);
      expect(preview.body).toMatchObject({ canSubmit: true, exceedsWfhLimit: true });

      const third = await submit({ type: 'WFH', startDate: day(2), endDate: day(2) });
      expect(third.body.request.exceedsWfhLimit).toBe(true);
      expect(third.body.issues).toEqual([
        expect.objectContaining({
          code: 'WFH_LIMIT',
          severity: 'warning',
          message: expect.stringMatching(
            /You already have 2 WFH days in March \d{4}\. This request is your 3rd \(limit 2\)\. You can still submit it\./,
          ),
        }),
      ]);

      // the approver sees the count and the dates, and can filter by the flag
      const list = await http()
        .get('/api/approvals?q=Karan&type=WFH')
        .set('Cookie', cookies.hr)
        .expect(200);
      const card = list.body.find((r: { id: string }) => r.id === third.body.request.id);
      expect(card.wfhLimit).toMatchObject({
        limit: 2,
        exceeds: true,
        months: [
          {
            taken: 2,
            requested: 1,
            total: 3,
            takenDates: [{ date: day(0) }, { date: day(1) }],
          },
        ],
      });
      const flagged = await http()
        .get('/api/approvals?flag=WFH_LIMIT')
        .set('Cookie', cookies.hr)
        .expect(200);
      const ids = flagged.body.map((r: { id: string }) => r.id);
      expect(ids).toContain(third.body.request.id);
      expect(ids).not.toContain(first.body.request.id);

      // WARN never blocks the decision
      await http()
        .post(`/api/approvals/${third.body.request.id}/approve`)
        .set('Cookie', cookies.hr)
        .send({})
        .expect(200);

      // cancelling an earlier one rechecks the later ones
      await http()
        .post(`/api/requests/${second.body.request.id}/cancel`)
        .set('Cookie', cookies.karan)
        .send({})
        .expect(200);
      expect(await flagOf(third.body.request.id)).toBe(false);
    });

    it('rechecks on edit and on reject', async () => {
      const m = 4;
      const d = (n: number) => iso(addDays(monday(m), n));
      const a = await submit({ type: 'WFH', startDate: d(0), endDate: d(1) }); // 2 days
      const b = await submit({ type: 'WFH', startDate: d(2), endDate: d(2) });
      expect(b.body.request.exceedsWfhLimit).toBe(true);

      // edit b into the next month: no longer over
      const edited = await http()
        .patch(`/api/requests/${b.body.request.id}`)
        .set('Cookie', cookies.karan)
        .send({ startDate: iso(monday(m + 1)), endDate: iso(monday(m + 1)) })
        .expect(200);
      expect(edited.body.request.exceedsWfhLimit).toBe(false);

      // a half day back in the month: 2 + 0.5 is over
      const c = await submit({
        type: 'WFH',
        startDate: d(3),
        endDate: d(3),
        isHalfDay: true,
        halfDaySession: 'FIRST_HALF',
      });
      expect(c.body.request.exceedsWfhLimit).toBe(true);
      // rejecting the earlier 2-day request clears it
      await http()
        .post(`/api/approvals/${a.body.request.id}/reject`)
        .set('Cookie', cookies.hr)
        .send({ comment: 'Team offsite' })
        .expect(200);
      expect(await flagOf(c.body.request.id)).toBe(false);
    });

    it('BLOCK rejects at submit; OFF skips the check; switching back recomputes flags', async () => {
      const m = 6;
      const d = (n: number) => iso(addDays(monday(m), n));
      await submit({ type: 'WFH', startDate: d(0), endDate: d(1) });

      await setSetting('wfhLimitMode', 'BLOCK');
      const blocked = await submit({ type: 'WFH', startDate: d(2), endDate: d(2) }, 422);
      expect(blocked.body.message).toMatch(/cannot be submitted/);

      await setSetting('wfhLimitMode', 'OFF');
      const free = await submit({ type: 'WFH', startDate: d(2), endDate: d(2) });
      expect(free.body.issues).toEqual([]);
      expect(free.body.request.exceedsWfhLimit).toBe(false);

      await setSetting('wfhLimitMode', 'WARN');
      expect(await flagOf(free.body.request.id)).toBe(true);
      await setSetting('wfhMonthlyLimit', 3);
      expect(await flagOf(free.body.request.id)).toBe(false);
      await setSetting('wfhMonthlyLimit', 2);
      expect(await flagOf(free.body.request.id)).toBe(true);
    });
  });

  describe('year-end rollover', () => {
    const lastYear = new Date().getUTCFullYear() - 1; // the seed marks it done
    const thisYear = lastYear + 1;
    const markerKey = `rolloverDone:${lastYear}`;

    it('is Admin-only, refused when done, and limited to valid years', async () => {
      await http()
        .post('/api/rollover/preview')
        .set('Cookie', cookies.hr)
        .send({ fromYear: lastYear })
        .expect(403);
      const status = await http()
        .get(`/api/rollover/status?fromYear=${lastYear}`)
        .set('Cookie', cookies.admin)
        .expect(200);
      expect(status.body.done).toMatchObject({ byName: 'Aarav Mehta' });
      const again = await http()
        .post('/api/rollover/run')
        .set('Cookie', cookies.admin)
        .send({ fromYear: lastYear })
        .expect(409);
      expect(again.body.message).toMatch(/already done/);
      await http()
        .post('/api/rollover/preview')
        .set('Cookie', cookies.admin)
        .send({ fromYear: lastYear - 1 })
        .expect(400);
    });

    it('dry run changes nothing; the run credits Casual; a second run is refused', async () => {
      const marker = await prisma.setting.findUniqueOrThrow({ where: { key: markerKey } });
      const balances = await prisma.leaveBalance.findMany({ where: { year: thisYear } });
      await prisma.setting.delete({ where: { key: markerKey } });
      try {
        const preview = await http()
          .post('/api/rollover/preview')
          .set('Cookie', cookies.admin)
          .send({ fromYear: lastYear })
          .expect(200);
        const tracked = await prisma.user.count({
          where: { isActive: true, role: { permissions: { has: 'leave.apply' } } },
        });
        expect(preview.body).toMatchObject({
          fromYear: lastYear,
          toYear: thisYear,
          targetLeaveType: 'Casual',
          minDays: 0,
          maxDays: 5,
          carryTypes: ['Sick', 'Casual'],
          done: null,
        });
        expect(preview.body.rows).toHaveLength(tracked);
        // no balances for last year in the seed: 10 + 10 unused, capped at 5, 15 lapse
        expect(preview.body.rows[0]).toMatchObject({ unused: 20, carried: 5, lapsed: 15 });
        expect(preview.body.rows.some((r: { name: string }) => r.name === 'Aarav Mehta')).toBe(
          false,
        );
        expect(await prisma.leaveBalance.findMany({ where: { year: thisYear } })).toEqual(balances);

        // two runs at the same moment: exactly one succeeds
        const runs = await Promise.all(
          [1, 2].map(() =>
            http()
              .post('/api/rollover/run')
              .set('Cookie', cookies.admin)
              .send({ fromYear: lastYear }),
          ),
        );
        expect(runs.map((r) => r.status).sort()).toEqual([201, 409]);
        const casual = await prisma.leaveBalance.findMany({
          where: { year: thisYear, leaveTypeId: casualId },
        });
        expect(casual.every((b) => Number(b.carriedForward) === 5)).toBe(true);
        expect(await prisma.setting.findUnique({ where: { key: markerKey } })).not.toBeNull();
        expect(
          await prisma.auditLog.count({
            where: { action: 'balances.rollover', createdAt: { gte: startedAt } },
          }),
        ).toBe(1);
      } finally {
        for (const b of balances) {
          await prisma.leaveBalance.update({
            where: { id: b.id },
            data: { carriedForward: b.carriedForward },
          });
        }
        await prisma.setting.upsert({
          where: { key: markerKey },
          create: { key: markerKey, value: marker.value as object, updatedBy: marker.updatedBy },
          update: { value: marker.value as object, updatedBy: marker.updatedBy },
        });
      }
    });

    it('cron endpoint: secret required, then idempotent', async () => {
      await http().post('/api/cron/rollover').expect(401);
      await http().post('/api/cron/rollover').set('x-cron-secret', 'wrong').expect(401);
      const secret = process.env.CRON_SECRET ?? '';
      expect(secret.length).toBeGreaterThanOrEqual(24);
      const res = await http().post('/api/cron/rollover').set('x-cron-secret', secret).expect(200);
      expect(res.body).toEqual({ fromYear: lastYear, alreadyDone: true });
    });
  });
});
