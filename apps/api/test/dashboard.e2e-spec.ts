/**
 * Dashboards, presence and calendar visibility against the seeded data. Read-only, except one
 * setting that is toggled and restored.
 */
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { addDays, todayInTimezone, toIsoDate } from '../src/common/dates';
import { PrismaService } from '../src/prisma/prisma.service';
import { sessionCookie, useDefaultSettings } from './session';

type Person = { name: string; email?: string; isHalfDay?: boolean; halfDaySession?: string };
const names = (list: Person[]) => list.map((p) => p.name);

describe('Dashboard, presence and visibility (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const c: Record<string, string[]> = {};
  let today: Date;
  let anchor = '';
  const startedAt = new Date();

  const http = () => request(app.getHttpServer());
  const get = (who: string, url: string, status = 200) =>
    http().get(url).set('Cookie', c[who]).expect(status);

  let restoreSettings: () => Promise<void> = async () => undefined;
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, { swagger: false });
    await app.init();
    restoreSettings = await useDefaultSettings(app);
    prisma = app.get(PrismaService);
    c.rohan = await sessionCookie(app, 'rohan@acme.test', 'Employee@123');
    c.priya = await sessionCookie(app, 'priya@acme.test', 'Employee@123');
    c.hr = await sessionCookie(app, 'hr@acme.test', 'Hr@12345');
    c.admin = await sessionCookie(app, 'admin@acme.test', 'Admin@123');
    today = todayInTimezone('Asia/Kolkata');
    // The seed anchors its "today" requests on Rohan's single-day approved casual leave.
    const r = await prisma.request.findFirstOrThrow({
      where: {
        status: 'APPROVED',
        type: 'LEAVE',
        leaveType: { name: 'Casual' },
        user: { empCode: 'EMP001' },
        // Not a planned-leave segment: people (and tests) may add plans on top of the seed.
        planId: null,
      },
      orderBy: { startDate: 'desc' },
    });
    anchor = toIsoDate(r.startDate);
  });

  afterAll(async () => {
    await http()
      .patch('/api/settings/employeePresenceVisibility')
      .set('Cookie', c.admin)
      .send({ value: 'TODAY_ONLY' });
    await prisma.auditLog.deleteMany({
      where: { createdAt: { gte: startedAt }, entityId: 'employeePresenceVisibility' },
    });
    await restoreSettings();
    await app.close();
  });

  describe('employee dashboard summary', () => {
    it('shows Sick and Casual with carried forward, paid total 20+, Unpaid taken, WFH vs 2', async () => {
      const res = await get('rohan', '/api/dashboard/summary');
      const user = await prisma.user.findUniqueOrThrow({ where: { email: 'rohan@acme.test' } });
      const stored = await prisma.leaveBalance.findMany({
        where: { userId: user.id, year: res.body.year },
        include: { leaveType: true },
      });
      expect(res.body.balances.map((b: { name: string }) => b.name)).toEqual(['Sick', 'Casual']);
      for (const b of stored) {
        const row = res.body.balances.find(
          (r: { leaveTypeId: number }) => r.leaveTypeId === b.leaveTypeId,
        );
        expect(row).toMatchObject({
          allocated: 10,
          carriedForward: Number(b.carriedForward),
          used: Number(b.used),
          pending: Number(b.pending),
          remaining:
            Number(b.allocated) + Number(b.carriedForward) - Number(b.used) - Number(b.pending),
        });
      }
      // seed: Rohan carried 3 days into Casual, so the paid total is 10 + 10 + 3
      expect(res.body.paid.total).toBe(23);
      expect(res.body.paid.remaining).toBe(
        (res.body.balances as { remaining: number }[]).reduce((t, r) => t + r.remaining, 0),
      );
      // seed: one approved 2-day Unpaid leave this year (the pending one does not count)
      expect(res.body.unpaidTaken).toEqual([expect.objectContaining({ name: 'Unpaid', days: 2 })]);
      expect(res.body).toMatchObject({ wfhMonthlyLimit: 2, wfhLimitMode: 'WARN' });
    });

    it('flags the WFH card at the limit (Sneha: 2 approved + a pending 3rd this month)', async () => {
      c.sneha = await sessionCookie(app, 'sneha@acme.test', 'Employee@123');
      const res = await get('sneha', '/api/dashboard/summary');
      expect(res.body.wfhThisMonth).toBe(2);
      expect(res.body.wfhAtLimit).toBe(true);
    });

    it('gives staff accounts no balances', async () => {
      const res = await get('hr', '/api/dashboard/summary');
      expect(res.body.balances).toEqual([]);
      expect(res.body.paid.total).toBe(0);
    });
  });

  describe('presence visibility (server side)', () => {
    it('the seeded day: who is away, AM/PM tags; staff accounts are not counted', async () => {
      // Read as HR (may see any date): the seed's "today" can be in the past by now.
      const res = await get('hr', `/api/dashboard/presence?date=${anchor}`);
      expect(res.body).toMatchObject({ date: anchor, status: 'WORKING', fellBack: false });
      expect(names(res.body.onLeave)).toEqual(
        expect.arrayContaining(['Rohan Verma', 'Vikram Singh']),
      );
      expect(res.body.onLeave.find((p: Person) => p.name === 'Vikram Singh')).toMatchObject({
        isHalfDay: true,
        halfDaySession: 'FIRST_HALF',
      });
      expect(names(res.body.wfh)).toEqual(expect.arrayContaining(['Ananya Iyer', 'Meera Nair']));
      const inOffice = names(res.body.inOffice);
      for (const away of ['Rohan Verma', 'Vikram Singh', 'Ananya Iyer', 'Meera Nair']) {
        expect(inOffice).not.toContain(away);
      }
      expect(inOffice).toContain('Sneha Reddy');
      // headcount = tracked employees only: Aarav (Admin) is not counted, Priya counted once
      const everyone = [...res.body.inOffice, ...res.body.wfh, ...res.body.onLeave];
      expect(everyone.filter((p: Person) => p.name === 'Priya Sharma')).toHaveLength(1);
      expect(names(everyone)).not.toContain('Aarav Mehta');
      const tracked = await prisma.user.count({
        where: { isActive: true, role: { permissions: { has: 'leave.apply' } } },
      });
      expect(res.body.headcount).toBe(tracked);
      expect(everyone).toHaveLength(tracked);
    });

    it('an employee cannot read a past date through the API: it falls back to today', async () => {
      const past = '2026-09-03'; // Rohan WFH in the seed, and other people's history
      const res = await get('rohan', `/api/dashboard/presence?date=${past}`);
      expect(res.body).toMatchObject({
        fellBack: true,
        requestedDate: past,
        date: toIsoDate(today),
        notice: "Colleagues' availability is visible for today only.",
      });
    });

    it('HR and Admin see past and future dates', async () => {
      const past = toIsoDate(addDays(today, -60));
      for (const who of ['hr', 'admin']) {
        const res = await get(who, `/api/dashboard/presence?date=${past}`);
        expect(res.body).toMatchObject({ date: past, fellBack: false });
      }
    });

    it('future dates for employees follow employeePresenceVisibility', async () => {
      let sat = addDays(today, 1);
      while (sat.getUTCDay() !== 6) sat = addDays(sat, 1);
      const future = toIsoDate(sat);
      expect((await get('rohan', `/api/dashboard/presence?date=${future}`)).body.fellBack).toBe(
        true,
      );
      await http()
        .patch('/api/settings/employeePresenceVisibility')
        .set('Cookie', c.admin)
        .send({ value: 'TODAY_AND_FUTURE' })
        .expect(200);
      const res = await get('rohan', `/api/dashboard/presence?date=${future}`);
      expect(res.body).toMatchObject({ date: future, fellBack: false, status: 'WEEKEND' });
      expect(res.body).toMatchObject({ inOffice: [], wfh: [], onLeave: [] });
      await http()
        .patch('/api/settings/employeePresenceVisibility')
        .set('Cookie', c.admin)
        .send({ value: 'TODAY_ONLY' })
        .expect(200);
    });

    it('reports holidays instead of lists, and validates the date', async () => {
      const holiday = await prisma.holiday.findFirstOrThrow({ orderBy: { date: 'asc' } });
      const res = await get('hr', `/api/dashboard/presence?date=${toIsoDate(holiday.date)}`);
      expect(res.body).toMatchObject({ status: 'HOLIDAY', holiday: holiday.name, inOffice: [] });
      await get('rohan', '/api/dashboard/presence?date=2026-02-30', 400);
      await get('rohan', '/api/dashboard/presence?date=yesterday', 400);
    });

    it("the calendar never returns colleagues' names for hidden dates", async () => {
      // September: Rohan's own WFH plus other people's leave (Meera sick, Ananya WFH)
      const month = '2026-09';
      const res = await get('rohan', `/api/calendar?month=${month}`);
      const days = res.body.days as {
        date: string;
        othersHidden: boolean;
        entries: { user: { name: string }; isMine: boolean }[];
      }[];
      const all = days.flatMap((d) => d.entries);
      expect(all.length).toBeGreaterThan(0); // his own WFH is still shown
      expect(all.every((e) => e.isMine && e.user.name === 'Rohan Verma')).toBe(true);
      expect(days.filter((d) => d.othersHidden).length).toBeGreaterThan(10);
      expect(res.body.hiddenNotice).toBe("Colleagues' availability is visible for today only.");
      expect(JSON.stringify(res.body)).not.toMatch(/Meera|Ananya/);

      const staff = await get('hr', `/api/calendar?month=${month}`);
      const staffNames = new Set(
        (staff.body.days as { entries: { user: { name: string } }[] }[]).flatMap((d) =>
          d.entries.map((e) => e.user.name),
        ),
      );
      expect(staffNames).toEqual(new Set(['Rohan Verma', 'Meera Nair', 'Ananya Iyer']));
      expect((staff.body.days as { othersHidden: boolean }[]).some((d) => d.othersHidden)).toBe(
        false,
      );
    });

    it('today in the calendar shows colleagues to employees (any day of the week)', async () => {
      const todayIso = toIsoDate(today);
      type Day = {
        date: string;
        isWeekend: boolean;
        holiday: unknown;
        othersHidden: boolean;
        entries: { user: { name: string } }[];
      };
      const dayOf = async () =>
        (
          (await get('rohan', `/api/calendar?month=${todayIso.slice(0, 7)}`)).body.days as Day[]
        ).find((d) => d.date === todayIso) as Day;
      const before = await dayOf();
      expect(before.othersHidden).toBe(false); // today is never hidden
      if (before.isWeekend || before.holiday) {
        expect(before.entries).toEqual([]); // closed days list nobody
        return;
      }
      // A working day: give a colleague an approved WFH today, then Rohan must see her.
      c.meera = await sessionCookie(app, 'meera@acme.test', 'Employee@123');
      const res = await http()
        .post('/api/requests')
        .set('Cookie', c.meera)
        .send({ type: 'WFH', startDate: todayIso, endDate: todayIso });
      const id: string | undefined = res.body.request?.id;
      try {
        if (id) {
          await http()
            .post(`/api/approvals/${id}/approve`)
            .set('Cookie', c.hr)
            .send({})
            .expect(200);
        }
        const after = await dayOf();
        expect(after.entries.map((e) => e.user.name)).toContain('Meera Nair');
      } finally {
        if (id) {
          await prisma.approval.deleteMany({ where: { requestId: id } });
          await prisma.auditLog.deleteMany({ where: { entityId: id } });
          await prisma.request.delete({ where: { id } });
        }
      }
    });
  });

  describe('staff dashboard', () => {
    const staffUrls = [
      '/api/dashboard/staff/today',
      '/api/dashboard/staff/attention',
      '/api/dashboard/staff/whos-out',
      '/api/dashboard/staff/trend',
      '/api/dashboard/staff/activity',
    ];

    it.each(staffUrls)('%s is closed to employees', async (url) => {
      await get('rohan', url, 403);
    });

    it("today's counts: pending approvals counts only what the viewer may decide", async () => {
      const hr = (await get('hr', '/api/dashboard/staff/today')).body;
      const admin = (await get('admin', '/api/dashboard/staff/today')).body;
      const pending = await prisma.request.count({ where: { status: 'PENDING' } });
      const priyaPending = await prisma.request.count({
        where: { status: 'PENDING', user: { email: 'priya@acme.test' } },
      });
      expect(priyaPending).toBeGreaterThan(0);
      // HR may not decide Priya's own (linked) requests; Admin may decide everything here
      expect(hr.pendingApprovals).toBe(pending - priyaPending);
      expect(admin.pendingApprovals).toBe(pending);
      expect(hr).toMatchObject({
        links: {
          pendingApprovals: { path: '/approvals', query: { status: 'PENDING' } },
          wfhToday: { path: '/presence', query: { date: 'today', status: 'WFH' } },
          onLeaveToday: { path: '/presence', query: { date: 'today', status: 'LEAVE' } },
          inOfficeToday: { path: '/presence', query: { date: 'today', status: 'IN_OFFICE' } },
        },
      });
      if (hr.status === 'WORKING') {
        expect(hr.wfhToday + hr.onLeaveToday + hr.inOfficeToday).toBe(hr.headcount);
      } else {
        // weekend or holiday: nobody is in office, on leave or WFH
        expect([hr.wfhToday, hr.onLeaveToday, hr.inOfficeToday]).toEqual([0, 0, 0]);
      }
    });

    it('the pending count matches the approvals list for each viewer', async () => {
      for (const who of ['hr', 'admin']) {
        const count = (await get(who, '/api/dashboard/staff/today')).body.pendingApprovals;
        const list = (await get(who, '/api/approvals?status=PENDING')).body;
        expect(list).toHaveLength(count);
      }
    });

    it('needs attention: old pending first, WFH over limit, Admin-only items, all linked', async () => {
      const hr = (await get('hr', '/api/dashboard/staff/attention')).body as {
        kind: string;
        link: { path: string; query: Record<string, string> };
      }[];
      const admin = (await get('admin', '/api/dashboard/staff/attention')).body as typeof hr;
      expect(hr.length).toBeLessThanOrEqual(10);
      expect(hr[0]?.kind).toBe('OLD_PENDING');
      expect(hr.some((i) => i.kind === 'WFH_LIMIT')).toBe(true);
      expect(hr.find((i) => i.kind === 'WFH_LIMIT')?.link).toEqual({
        path: '/approvals',
        query: { status: 'PENDING', flag: 'WFH_LIMIT' },
      });
      // HR never sees Admin-only items
      for (const kind of ['LINKED_HR_PENDING', 'ROLLOVER_PENDING', 'CONFIG_CHANGES']) {
        expect(hr.some((i) => i.kind === kind)).toBe(false);
      }
      expect(admin.some((i) => i.kind === 'LINKED_HR_PENDING')).toBe(true);
      // the seed marks last year's rollover as done
      expect(admin.some((i) => i.kind === 'ROLLOVER_PENDING')).toBe(false);
      for (const item of [...hr, ...admin]) expect(item.link.path).toMatch(/^\//);
    });

    it("who's out: today's list with AM/PM tags and a 7-day strip that links to presence", async () => {
      const res = (await get('hr', '/api/dashboard/staff/whos-out')).body;
      expect(res.next7).toHaveLength(7);
      expect(res.next7[0]).toMatchObject({
        date: toIsoDate(addDays(today, 1)),
        link: { path: '/presence', query: { date: toIsoDate(addDays(today, 1)) } },
      });
      if (toIsoDate(today) === anchor) {
        expect(res.onLeave.find((p: Person) => p.name === 'Vikram Singh')).toMatchObject({
          isHalfDay: true,
          halfDaySession: 'FIRST_HALF',
        });
      }
      for (const d of res.next7) expect(d.away).toBe(d.onLeave + d.wfh);
    });

    it('trend: 6 months by default, stacked by type, matching approved requests', async () => {
      const res = (await get('hr', '/api/dashboard/staff/trend')).body;
      expect(res.months).toHaveLength(6);
      expect(res.series).toEqual(['Sick', 'Casual', 'Unpaid', 'WFH']);
      const sum = (key: string) =>
        res.months.reduce(
          (t: number, m: { values: Record<string, number> }) => t + m.values[key],
          0,
        );
      expect(sum('Unpaid')).toBeGreaterThan(0);
      expect(sum('WFH')).toBeGreaterThan(0);
      const custom = (await get('hr', '/api/dashboard/staff/trend?from=2026-01&to=2026-12')).body;
      expect(custom.months).toHaveLength(12);
      await get('hr', '/api/dashboard/staff/trend?from=2026-12&to=2026-01', 400);
      await get('hr', '/api/dashboard/staff/trend?from=2020-01&to=2026-12', 400);
    });

    it('activity: request activity for HR; Admin also sees configuration; each row links', async () => {
      type Item = {
        id: string;
        action: string;
        request: { id: string; employee: string } | null;
        link: { path: string; query: Record<string, string> };
      };
      // Fresh activity from HR's own (linked) employee account: only Admin may see it.
      c.priya = await sessionCookie(app, 'priya@acme.test', 'Employee@123');
      const res = await http()
        .post('/api/requests')
        .set('Cookie', c.priya)
        .send({ type: 'WFH', startDate: '2032-02-02', endDate: '2032-02-02' })
        .expect(201);
      const id: string = res.body.request.id;
      try {
        const hr = (await get('hr', '/api/dashboard/staff/activity')).body as Item[];
        const admin = (await get('admin', '/api/dashboard/staff/activity?limit=50')).body as Item[];
        expect(hr.length).toBeLessThanOrEqual(20);
        expect(hr.every((a) => /^(request|plan)\./.test(a.action))).toBe(true);
        expect(hr.some((a) => a.request?.id === id)).toBe(false);
        expect(hr.some((a) => a.request?.employee === 'Priya Sharma')).toBe(false);
        expect(admin[0]).toMatchObject({
          action: 'request.submitted',
          request: { id, employee: 'Priya Sharma' },
          link: { path: '/approvals', query: { status: 'PENDING', id } },
        });
        // Admin also sees configuration changes; HR does not
        await http()
          .patch('/api/settings/pendingAlertDays')
          .set('Cookie', c.admin)
          .send({ value: 3 })
          .expect(200);
        await http()
          .patch('/api/settings/pendingAlertDays')
          .set('Cookie', c.admin)
          .send({ value: 2 })
          .expect(200);
        const config = (await get('admin', '/api/dashboard/staff/activity')).body as Item[];
        expect(config[0]).toMatchObject({
          action: 'setting.updated',
          link: { path: '/admin/settings' },
        });
        const hrAfter = (await get('hr', '/api/dashboard/staff/activity')).body as Item[];
        expect(hrAfter.some((a) => a.action === 'setting.updated')).toBe(false);
        for (const a of [...hr, ...admin]) expect(a.link.path).toMatch(/^\//);
      } finally {
        await prisma.auditLog.deleteMany({
          where: {
            OR: [{ entityId: id }, { entityId: 'pendingAlertDays', createdAt: { gte: startedAt } }],
          },
        });
        await prisma.request.delete({ where: { id } });
      }
    });
  });
});
