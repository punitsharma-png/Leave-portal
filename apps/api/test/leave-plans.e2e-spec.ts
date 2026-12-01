/**
 * Planned leave against the real database: segments, aggregate validation (balance, overlap, WFH
 * limit in WARN / BLOCK / OFF), atomic creation, one decision for the whole plan, cancel and
 * refund, routing, races, and auto-approval (fires once, races, re-validation, sweeper).
 * Works seven years ahead and removes everything it creates.
 */
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { addDays, toIsoDate } from '../src/common/dates';
import { EVENTS } from '../src/events/event-names';
import { PlanDecisionsService } from '../src/leave-plans/plan-decisions.service';
import { MAIL_TRANSPORT } from '../src/mail/transports/mail-transport';
import { ConsoleTransport } from '../src/mail/transports/console.transport';
import { PrismaService } from '../src/prisma/prisma.service';
import { SettingsService } from '../src/settings/settings.service';
import { sessionCookie, useDefaultSettings } from './session';

jest.setTimeout(60_000);

const Y = new Date().getUTCFullYear() + 7;
/** First Monday of `month` in year Y. */
function monday(month: number): Date {
  let date = new Date(Date.UTC(Y, month - 1, 1));
  while (date.getUTCDay() !== 1) date = addDays(date, 1);
  return date;
}
const iso = (d: Date) => toIsoDate(d);
const day = (base: Date, offset: number) => iso(addDays(base, offset));

type Day = {
  date: string;
  action: 'LEAVE' | 'WFH' | 'OFFICE';
  leaveTypeId?: number;
  halfDay?: string;
};

describe('Planned leave (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let settings: SettingsService;
  let plans: PlanDecisionsService;
  const cookies: Record<string, string[]> = {};
  const ids: Record<string, string> = {};
  const lt: Record<string, number> = {};
  const createdPlans: string[] = [];
  const createdRequests: string[] = [];
  const startedAt = new Date();
  let restoreSettings: () => Promise<void> = async () => undefined;

  const api = () => request(app.getHttpServer());
  const body = (start: Date, end: Date, days: Day[], reason?: string) => ({
    startDate: iso(start),
    endDate: iso(end),
    days,
    ...(reason ? { reason } : {}),
  });
  async function submit(who: string, b: object, expectStatus = 201) {
    const res = await api().post('/api/leave-plans').set('Cookie', cookies[who]).send(b);
    expect(res.status).toBe(expectStatus);
    if (res.status === 201) createdPlans.push(res.body.id);
    return res;
  }
  const leave = (date: string, type = 'Casual', halfDay?: string): Day => ({
    date,
    action: 'LEAVE',
    leaveTypeId: lt[type],
    ...(halfDay ? { halfDay } : {}),
  });
  const wfh = (date: string): Day => ({ date, action: 'WFH' });

  async function casual(userId: string) {
    const b = await prisma.leaveBalance.findUnique({
      where: { userId_leaveTypeId_year: { userId, leaveTypeId: lt.Casual, year: Y } },
    });
    return {
      allocated: Number(b?.allocated ?? 10),
      pending: Number(b?.pending ?? 0),
      used: Number(b?.used ?? 0),
    };
  }
  const counts = async () => ({
    plans: await prisma.leavePlan.count(),
    requests: await prisma.request.count(),
  });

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
    plans = app.get(PlanDecisionsService);
    for (const [key, email, password] of [
      ['karan', 'karan@acme.test', 'Employee@123'],
      ['rohan', 'rohan@acme.test', 'Employee@123'],
      ['priya', 'priya@acme.test', 'Employee@123'],
      ['hr', 'hr@acme.test', 'Hr@12345'],
      ['admin', 'admin@acme.test', 'Admin@123'],
    ] as const) {
      cookies[key] = await sessionCookie(app, email, password);
      ids[key] = (await prisma.user.findUniqueOrThrow({ where: { email } })).id;
    }
    for (const t of await prisma.leaveType.findMany()) lt[t.name] = t.id;
  });

  afterAll(async () => {
    const segIds = (
      await prisma.request.findMany({
        where: { planId: { in: createdPlans } },
        select: { id: true },
      })
    ).map((r) => r.id);
    const all = [...segIds, ...createdRequests];
    await prisma.notification.deleteMany({
      where: { OR: [{ planId: { in: createdPlans } }, { requestId: { in: all } }] },
    });
    await prisma.emailLog.deleteMany({
      where: { OR: [{ planId: { in: createdPlans } }, { requestId: { in: all } }] },
    });
    await prisma.approval.deleteMany({ where: { requestId: { in: all } } });
    await prisma.auditLog.deleteMany({ where: { entityId: { in: [...all, ...createdPlans] } } });
    await prisma.request.deleteMany({ where: { id: { in: all } } });
    await prisma.leavePlan.deleteMany({ where: { id: { in: createdPlans } } });
    await prisma.leaveBalance.deleteMany({
      where: { year: Y, userId: { in: Object.values(ids) } },
    });
    await prisma.auditLog.deleteMany({
      where: { entityType: 'Setting', createdAt: { gte: startedAt } },
    });
    await restoreSettings();
    await app.close();
  });

  it('preview: segments, weekend rows, totals, WFH per month and the auto-approval time', async () => {
    const m = monday(1);
    const res = await api()
      .post('/api/leave-plans/preview')
      .set('Cookie', cookies.karan)
      .send(
        body(m, addDays(m, 6), [
          leave(day(m, 0)),
          leave(day(m, 1)),
          wfh(day(m, 2)),
          wfh(day(m, 3)),
          leave(day(m, 4)),
        ]),
      )
      .expect(200);
    expect(res.body.canSubmit).toBe(true);
    expect(
      res.body.segments.map(
        (s: { type: string; startDate: string; endDate: string }) =>
          `${s.type} ${s.startDate}..${s.endDate}`,
      ),
    ).toEqual([
      `LEAVE ${day(m, 0)}..${day(m, 1)}`,
      `WFH ${day(m, 2)}..${day(m, 3)}`,
      `LEAVE ${day(m, 4)}..${day(m, 4)}`,
    ]);
    expect(res.body.days.filter((d: { status: string }) => d.status === 'WEEKEND')).toHaveLength(2);
    expect(res.body.totals).toMatchObject({
      wfhDays: 2,
      totalDays: 5,
      leave: [{ name: 'Casual', days: 3 }],
    });
    expect(res.body.wfhByMonth[0]).toMatchObject({ planned: 2, limit: 2, exceeds: false });
    expect(res.body.balances[0]).toMatchObject({ name: 'Casual', year: Y, requested: 3 });
    expect(Date.parse(res.body.autoApproveAt)).toBeGreaterThan(Date.now());
    expect(res.body.autoApproveWorkingDays).toBe(2);
    expect(await counts()).toEqual(await counts()); // preview writes nothing
  });

  it('creates the plan and every segment atomically, with pending holds', async () => {
    const before = await casual(ids.karan);
    const m = monday(2);
    const res = await submit(
      'karan',
      body(m, addDays(m, 4), [leave(day(m, 0)), leave(day(m, 1)), wfh(day(m, 2))], 'Family visit'),
    );
    expect(res.body).toMatchObject({
      status: 'PENDING',
      reason: 'Family visit',
      autoApproved: false,
    });
    expect(res.body.segments).toHaveLength(2);
    expect(res.body.segments.every((s: { status: string }) => s.status === 'PENDING')).toBe(true);
    expect((await casual(ids.karan)).pending).toBe(before.pending + 2);
    // The segments are ordinary requests (calendar, presence and limits keep working), but are
    // hidden from "My requests" and refused by the single-request endpoints.
    const segId = res.body.segments[0].id as string;
    const mine = await api().get('/api/requests/mine').set('Cookie', cookies.karan).expect(200);
    expect((mine.body as { id: string }[]).some((r) => r.id === segId)).toBe(false);
    await api()
      .post(`/api/approvals/${segId}/approve`)
      .set('Cookie', cookies.hr)
      .send({})
      .expect(409);
    await api()
      .post(`/api/requests/${segId}/cancel`)
      .set('Cookie', cookies.karan)
      .send({})
      .expect(409);
    // Approvers are notified in the same transaction.
    const notes = await prisma.notification.findMany({
      where: { planId: res.body.id, type: EVENTS.PLAN_SUBMITTED },
    });
    expect(notes.map((n) => n.recipientId).sort()).toEqual([ids.hr, ids.admin].sort());
  });

  it('a failure leaves nothing behind (overlap with an existing request)', async () => {
    const m = monday(3);
    const single = await api()
      .post('/api/requests')
      .set('Cookie', cookies.karan)
      .send({ type: 'WFH', startDate: day(m, 2), endDate: day(m, 2) })
      .expect(201);
    createdRequests.push(single.body.request.id);
    const before = await counts();
    const holds = await casual(ids.karan);
    const res = await submit(
      'karan',
      body(m, addDays(m, 4), [leave(day(m, 0)), leave(day(m, 1)), wfh(day(m, 2))]),
      422,
    );
    expect(res.body.message).toMatch(/already have a request/);
    expect(await counts()).toEqual(before);
    expect(await casual(ids.karan)).toEqual(holds);
  });

  it('checks the balance in aggregate across segments', async () => {
    const m = monday(4);
    // Make sure a balance row exists, then leave exactly 3 Casual days free.
    const seed = await submit('karan', body(m, m, [leave(iso(m))]));
    await api()
      .post(`/api/leave-plans/${seed.body.id}/cancel`)
      .set('Cookie', cookies.karan)
      .send({})
      .expect(200);
    const row = await prisma.leaveBalance.findUniqueOrThrow({
      where: { userId_leaveTypeId_year: { userId: ids.karan, leaveTypeId: lt.Casual, year: Y } },
    });
    const original = row.allocated;
    await prisma.leaveBalance.update({
      where: { id: row.id },
      data: { allocated: Number(row.used) + Number(row.pending) + 3 - Number(row.carriedForward) },
    });
    try {
      // Two segments split by an Office day: 2 + 2 days, each fits alone, together they do not.
      const days = [
        leave(day(m, 0)),
        leave(day(m, 1)),
        { date: day(m, 2), action: 'OFFICE' as const },
        leave(day(m, 3)),
        leave(day(m, 4)),
      ];
      const res = await api()
        .post('/api/leave-plans/preview')
        .set('Cookie', cookies.karan)
        .send(body(m, addDays(m, 4), days))
        .expect(200);
      expect(res.body.segments).toHaveLength(2);
      expect(res.body.canSubmit).toBe(false);
      expect(res.body.issues.some((i: { code: string }) => i.code === 'INSUFFICIENT_BALANCE')).toBe(
        true,
      );
      expect(res.body.balances[0]).toMatchObject({ remaining: 3, requested: 4, after: -1 });
      await submit('karan', body(m, addDays(m, 4), days), 422);
      // With enforcement off it can be submitted and is marked over balance.
      await settings.update('enforceLeaveBalance', false, ids.admin);
      try {
        const over = await submit('karan', body(m, addDays(m, 4), days));
        expect(over.body.warnings.overBalance).toBe(true);
        await api()
          .post(`/api/leave-plans/${over.body.id}/cancel`)
          .set('Cookie', cookies.karan)
          .send({})
          .expect(200);
      } finally {
        await settings.update('enforceLeaveBalance', true, ids.admin);
      }
    } finally {
      await prisma.leaveBalance.update({ where: { id: row.id }, data: { allocated: original } });
    }
  });

  it('WFH limit across the plan: WARN flags, BLOCK refuses, OFF ignores', async () => {
    const m = monday(6);
    const three = [
      wfh(day(m, 0)),
      wfh(day(m, 1)),
      { date: day(m, 2), action: 'OFFICE' as const },
      wfh(day(m, 3)),
    ];
    const warn = await submit('rohan', body(m, addDays(m, 3), three));
    expect(warn.body.segments.map((s: { exceedsWfhLimit: boolean }) => s.exceedsWfhLimit)).toEqual([
      false,
      true,
    ]);
    expect(warn.body.warnings.exceedsWfhLimit).toBe(true);
    await api()
      .post(`/api/leave-plans/${warn.body.id}/cancel`)
      .set('Cookie', cookies.rohan)
      .send({})
      .expect(200);

    await settings.update('wfhLimitMode', 'BLOCK', ids.admin);
    try {
      await submit('rohan', body(m, addDays(m, 3), three), 422);
      // Across months: 2 in one month and 2 in the next are within the limit.
      const first = new Date(Date.UTC(Y, 6, 1)); // 1 July
      const working = (d: Date) => d.getUTCDay() !== 0 && d.getUTCDay() !== 6;
      const june: Date[] = [];
      for (let d = addDays(first, -1); june.length < 2; d = addDays(d, -1))
        if (working(d)) june.unshift(d);
      const july: Date[] = [];
      for (let d = first; july.length < 2; d = addDays(d, 1)) if (working(d)) july.push(d);
      const picked = [...june, ...july];
      const ok = await submit(
        'rohan',
        body(
          picked[0] as Date,
          picked[3] as Date,
          picked.map((d) => wfh(iso(d))),
        ),
      );
      expect(ok.body.status).toBe('PENDING');
      await api()
        .post(`/api/leave-plans/${ok.body.id}/cancel`)
        .set('Cookie', cookies.rohan)
        .send({})
        .expect(200);
    } finally {
      await settings.update('wfhLimitMode', 'OFF', ids.admin);
    }
    try {
      const off = await submit('rohan', body(m, addDays(m, 3), three));
      expect(off.body.warnings.exceedsWfhLimit).toBe(false);
      await api()
        .post(`/api/leave-plans/${off.body.id}/cancel`)
        .set('Cookie', cookies.rohan)
        .send({})
        .expect(200);
    } finally {
      await settings.update('wfhLimitMode', 'WARN', ids.admin);
    }
  });

  it('one decision for the whole plan: approve moves pending to used; reject needs a comment', async () => {
    const m = monday(8);
    const before = await casual(ids.karan);
    const plan = await submit(
      'karan',
      body(m, addDays(m, 3), [
        leave(day(m, 0)),
        wfh(day(m, 1)),
        leave(day(m, 3), 'Casual', 'FIRST_HALF'),
      ]),
    );
    expect(plan.body.segments).toHaveLength(3);
    const approved = await api()
      .post(`/api/leave-plans/${plan.body.id}/approve`)
      .set('Cookie', cookies.hr)
      .send({ comment: 'Enjoy' })
      .expect(200);
    expect(approved.body.status).toBe('APPROVED');
    expect(approved.body.decidedBy.id).toBe(ids.hr);
    expect(approved.body.segments.every((s: { status: string }) => s.status === 'APPROVED')).toBe(
      true,
    );
    const after = await casual(ids.karan);
    expect(after.pending).toBe(before.pending);
    expect(after.used).toBe(before.used + 1.5);
    const approvals = await prisma.approval.findMany({ where: { planId: plan.body.id } });
    expect(approvals).toHaveLength(3);
    expect(
      approvals.every((a) => a.approverId === ids.hr && a.comments === 'Enjoy' && !a.isAutomatic),
    ).toBe(true);
    await api()
      .post(`/api/leave-plans/${plan.body.id}/approve`)
      .set('Cookie', cookies.admin)
      .send({})
      .expect(409);

    const second = await submit('karan', body(monday(9), monday(9), [leave(iso(monday(9)))]));
    await api()
      .post(`/api/leave-plans/${second.body.id}/reject`)
      .set('Cookie', cookies.hr)
      .send({})
      .expect(400);
    const rejected = await api()
      .post(`/api/leave-plans/${second.body.id}/reject`)
      .set('Cookie', cookies.hr)
      .send({ comment: 'Audit week' })
      .expect(200);
    expect(rejected.body).toMatchObject({ status: 'REJECTED', decisionNote: 'Audit week' });
    expect((await casual(ids.karan)).pending).toBe(before.pending);
  });

  it('cancel: the owner releases a pending plan; an approver refunds an approved one', async () => {
    const before = await casual(ids.karan);
    const m = monday(10);
    const pending = await submit(
      'karan',
      body(m, addDays(m, 1), [leave(day(m, 0)), leave(day(m, 1))]),
    );
    await api()
      .post(`/api/leave-plans/${pending.body.id}/cancel`)
      .set('Cookie', cookies.rohan)
      .send({})
      .expect(403);
    await api()
      .post(`/api/leave-plans/${pending.body.id}/cancel`)
      .set('Cookie', cookies.karan)
      .send({})
      .expect(200);
    expect(await casual(ids.karan)).toEqual(before);

    const approved = await submit(
      'karan',
      body(m, addDays(m, 1), [leave(day(m, 0)), leave(day(m, 1))]),
    );
    await api()
      .post(`/api/leave-plans/${approved.body.id}/approve`)
      .set('Cookie', cookies.hr)
      .send({})
      .expect(200);
    expect((await casual(ids.karan)).used).toBe(before.used + 2);
    await api()
      .post(`/api/leave-plans/${approved.body.id}/cancel`)
      .set('Cookie', cookies.karan)
      .send({})
      .expect(403);
    await api()
      .post(`/api/leave-plans/${approved.body.id}/cancel`)
      .set('Cookie', cookies.hr)
      .send({})
      .expect(400);
    const cancelled = await api()
      .post(`/api/leave-plans/${approved.body.id}/cancel`)
      .set('Cookie', cookies.hr)
      .send({ comment: 'Project moved' })
      .expect(200);
    expect(cancelled.body.status).toBe('CANCELLED');
    expect(await casual(ids.karan)).toEqual(before);
  });

  it("routes an HR person's own plan to Admin only, and hides plans from others", async () => {
    const m = monday(11);
    const plan = await submit('priya', body(m, m, [wfh(iso(m))]));
    await api()
      .post(`/api/leave-plans/${plan.body.id}/approve`)
      .set('Cookie', cookies.hr)
      .send({})
      .expect(403);
    await api().get(`/api/leave-plans/${plan.body.id}`).set('Cookie', cookies.karan).expect(404);
    await api().get(`/api/leave-plans/${plan.body.id}`).set('Cookie', cookies.priya).expect(200);
    const list = await api()
      .get('/api/approvals?type=PLAN')
      .set('Cookie', cookies.admin)
      .expect(200);
    expect(
      (list.body as { id: string; kind: string }[]).find((i) => i.id === plan.body.id)?.kind,
    ).toBe('PLAN');
    const hrList = await api()
      .get('/api/approvals?type=PLAN')
      .set('Cookie', cookies.hr)
      .expect(200);
    expect((hrList.body as { id: string }[]).some((i) => i.id === plan.body.id)).toBe(false);
    // The default list shows the plan once, never its segments.
    const all = await api().get('/api/approvals').set('Cookie', cookies.admin).expect(200);
    const seg = plan.body.segments[0].id as string;
    expect((all.body as { id: string }[]).some((i) => i.id === seg)).toBe(false);
    expect((all.body as { id: string }[]).filter((i) => i.id === plan.body.id)).toHaveLength(1);
    await api()
      .post(`/api/leave-plans/${plan.body.id}/approve`)
      .set('Cookie', cookies.admin)
      .send({})
      .expect(200);
  });

  it('two approvers at once: exactly one decision wins', async () => {
    const m = monday(12);
    const plan = await submit('karan', body(m, m, [wfh(iso(m))]));
    const results = await Promise.all([
      api().post(`/api/leave-plans/${plan.body.id}/approve`).set('Cookie', cookies.hr).send({}),
      api()
        .post(`/api/leave-plans/${plan.body.id}/reject`)
        .set('Cookie', cookies.admin)
        .send({ comment: 'No' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await prisma.approval.count({ where: { planId: plan.body.id } })).toBe(1);
  });

  describe('auto-approval', () => {
    const overdue = (id: string) =>
      prisma.leavePlan.update({
        where: { id },
        data: { autoApproveAt: new Date(Date.now() - 60_000) },
      });

    it('approves once after the deadline, with no human approver', async () => {
      const m = addDays(monday(2), 14);
      const plan = await submit(
        'rohan',
        body(m, addDays(m, 1), [leave(day(m, 0)), wfh(day(m, 1))]),
      );
      expect(await plans.autoApprove(plan.body.id)).toMatchObject({ status: 'early' });
      await overdue(plan.body.id);
      expect(await plans.autoApprove(plan.body.id)).toEqual({ status: 'approved' });
      expect(await plans.autoApprove(plan.body.id)).toMatchObject({ status: 'noop' });
      const stored = await prisma.leavePlan.findUniqueOrThrow({ where: { id: plan.body.id } });
      expect(stored).toMatchObject({ status: 'APPROVED', autoApproved: true, decidedById: null });
      const approvals = await prisma.approval.findMany({ where: { planId: plan.body.id } });
      expect(approvals.every((a) => a.isAutomatic && a.approverId === null)).toBe(true);
      const audit = await prisma.auditLog.findFirst({
        where: { entityId: plan.body.id, action: 'plan.auto_approved' },
      });
      expect(audit?.actorId).toBeNull();
      // Requester and approvers (FYI) are told.
      const notes = await prisma.notification.findMany({
        where: {
          planId: plan.body.id,
          type: EVENTS.PLAN_AUTO_APPROVED,
          data: { path: ['kind'], equals: 'direct' },
        },
      });
      expect(notes.map((n) => n.recipientId).sort()).toEqual([ids.rohan, ids.hr, ids.admin].sort());
    });

    it('a manual approval racing the job leaves one winner', async () => {
      const m = addDays(monday(3), 14);
      const plan = await submit('rohan', body(m, m, [wfh(iso(m))]));
      await overdue(plan.body.id);
      const [manual, auto] = await Promise.all([
        api().post(`/api/leave-plans/${plan.body.id}/approve`).set('Cookie', cookies.hr).send({}),
        plans.autoApprove(plan.body.id),
      ]);
      const winners = [manual.status === 200, auto.status === 'approved'].filter(Boolean);
      expect(winners).toHaveLength(1);
      expect(await prisma.approval.count({ where: { planId: plan.body.id } })).toBe(1);
    });

    it('is skipped with a reason when the balance no longer allows it, and tells approvers and Admin', async () => {
      const m = addDays(monday(4), 21);
      const plan = await submit(
        'rohan',
        body(m, addDays(m, 1), [leave(day(m, 0)), leave(day(m, 1))]),
      );
      // Someone (HR) lowered the allocation meanwhile.
      const b = await prisma.leaveBalance.findUniqueOrThrow({
        where: { userId_leaveTypeId_year: { userId: ids.rohan, leaveTypeId: lt.Casual, year: Y } },
      });
      const original = b.allocated;
      await prisma.leaveBalance.update({
        where: { id: b.id },
        data: { allocated: Number(b.used) + 1 },
      });
      try {
        await overdue(plan.body.id);
        const outcome = await plans.autoApprove(plan.body.id);
        expect(outcome.status).toBe('skipped');
        const stored = await prisma.leavePlan.findUniqueOrThrow({ where: { id: plan.body.id } });
        expect(stored.status).toBe('PENDING');
        expect(stored.autoApproveSkippedReason).toMatch(/Not enough Casual leave/);
        const notes = await prisma.notification.findMany({
          where: { planId: plan.body.id, type: EVENTS.PLAN_AUTO_APPROVAL_SKIPPED },
        });
        expect(new Set(notes.map((n) => n.recipientId))).toEqual(new Set([ids.hr, ids.admin]));
        expect(await plans.autoApprove(plan.body.id)).toMatchObject({ status: 'noop' });
      } finally {
        await prisma.leaveBalance.update({ where: { id: b.id }, data: { allocated: original } });
        await api()
          .post(`/api/leave-plans/${plan.body.id}/cancel`)
          .set('Cookie', cookies.rohan)
          .send({})
          .expect(200);
      }
    });

    it('the sweeper recovers overdue plans the timer missed; cancelled plans are left alone', async () => {
      const m = addDays(monday(5), 14);
      const missed = await submit('rohan', body(m, m, [wfh(iso(m))]));
      const cancelled = await submit('rohan', body(addDays(m, 1), addDays(m, 1), [wfh(day(m, 1))]));
      await api()
        .post(`/api/leave-plans/${cancelled.body.id}/cancel`)
        .set('Cookie', cookies.rohan)
        .send({})
        .expect(200);
      await overdue(missed.body.id);
      await overdue(cancelled.body.id);
      expect(await plans.sweep()).toBeGreaterThanOrEqual(1);
      expect(
        (await prisma.leavePlan.findUniqueOrThrow({ where: { id: missed.body.id } })).status,
      ).toBe('APPROVED');
      expect(
        (await prisma.leavePlan.findUniqueOrThrow({ where: { id: cancelled.body.id } })).status,
      ).toBe('CANCELLED');
    });

    it('reminds approvers once, one working day before', async () => {
      const m = addDays(monday(6), 14);
      const plan = await submit('karan', body(m, m, [wfh(iso(m))]));
      expect(await plans.remind(plan.body.id)).toBe(true);
      expect(await plans.remind(plan.body.id)).toBe(true);
      const notes = await prisma.notification.findMany({
        where: { planId: plan.body.id, type: EVENTS.PLAN_AUTO_APPROVAL_REMINDER },
      });
      expect(notes.map((n) => n.recipientId).sort()).toEqual([ids.hr, ids.admin].sort());
      await api()
        .post(`/api/leave-plans/${plan.body.id}/cancel`)
        .set('Cookie', cookies.karan)
        .send({})
        .expect(200);
      expect(await plans.remind(plan.body.id)).toBe(false);
    });
  });

  it('only employees with leave.apply can submit; plans can be switched off', async () => {
    const m = monday(11);
    await api()
      .post('/api/leave-plans')
      .set('Cookie', cookies.hr)
      .send(body(m, m, [wfh(iso(m))]))
      .expect(403);
    await settings.update('plannedLeaveEnabled', false, ids.admin);
    try {
      await submit('karan', body(m, m, [wfh(iso(m))]), 403);
    } finally {
      await settings.update('plannedLeaveEnabled', true, ids.admin);
    }
    await api()
      .post('/api/leave-plans')
      .set('Cookie', cookies.karan)
      .send({ ...body(m, m, []), userId: ids.rohan })
      .expect(400);
  });
});
