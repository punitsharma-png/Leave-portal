/**
 * Requests module against the real seeded database.
 * Uses Karan (EMP005) on dates two years ahead (no seed data there) plus one past date.
 * Cleans up everything it creates and restores every setting it changes.
 */
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { addDays, toIsoDate } from '../src/common/dates';
import { PrismaService } from '../src/prisma/prisma.service';
import { useDefaultSettings } from './session';

const Y = new Date().getUTCFullYear() + 2;
const PAST_YEAR = 2020;

/** First Monday of the given month of year Y. */
function monday(month: number, year = Y): Date {
  let date = new Date(Date.UTC(year, month - 1, 1));
  while (date.getUTCDay() !== 1) date = addDays(date, 1);
  return date;
}
const iso = (date: Date): string => toIsoDate(date);

describe('Requests (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let karan: string[];
  let hr: string[];
  let admin: string[];
  let karanId: string;
  let casualId: number;
  let sickId: number;
  const created: string[] = [];
  const originalSettings: Record<string, unknown> = {};

  const http = () => request(app.getHttpServer());
  const login = async (email: string, password: string): Promise<string[]> =>
    (await http().post('/api/auth/login').send({ email, password }).expect(200)).get(
      'Set-Cookie',
    ) ?? [];

  async function setSetting(key: string, value: unknown): Promise<void> {
    if (!(key in originalSettings)) {
      originalSettings[key] = (await http().get('/api/settings').set('Cookie', admin)).body[key];
    }
    await http().patch(`/api/settings/${key}`).set('Cookie', admin).send({ value }).expect(200);
  }

  async function balance(leaveTypeId: number, year: number) {
    const row = await prisma.leaveBalance.findUnique({
      where: { userId_leaveTypeId_year: { userId: karanId, leaveTypeId, year } },
    });
    return { pending: Number(row?.pending ?? 0), used: Number(row?.used ?? 0) };
  }

  async function submit(cookie: string[], body: Record<string, unknown>, url = '/api/requests') {
    const res = await http().post(url).set('Cookie', cookie).send(body);
    if (res.status === 201) created.push(res.body.request.id);
    return res;
  }

  let restoreSettings: () => Promise<void> = async () => undefined;
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, { swagger: false });
    await app.init();
    restoreSettings = await useDefaultSettings(app);
    prisma = app.get(PrismaService);
    karan = await login('karan@acme.test', 'Employee@123');
    hr = await login('hr@acme.test', 'Hr@12345');
    admin = await login('admin@acme.test', 'Admin@123');
    karanId = (await prisma.user.findUniqueOrThrow({ where: { email: 'karan@acme.test' } })).id;
    casualId = (await prisma.leaveType.findUniqueOrThrow({ where: { name: 'Casual' } })).id;
    sickId = (await prisma.leaveType.findUniqueOrThrow({ where: { name: 'Sick' } })).id;
  });

  afterAll(async () => {
    for (const [key, value] of Object.entries(originalSettings)) {
      await http().patch(`/api/settings/${key}`).set('Cookie', admin).send({ value });
    }
    // Cancel anything still pending (releases balances), then remove the test rows entirely.
    for (const id of created) {
      await http().post(`/api/requests/${id}/cancel`).set('Cookie', karan).send({});
    }
    await prisma.auditLog.deleteMany({ where: { entityId: { in: created } } });
    await prisma.request.deleteMany({ where: { id: { in: created } } });
    await prisma.leaveBalance.deleteMany({
      where: { userId: karanId, year: { in: [PAST_YEAR, Y, Y + 1] } },
    });
    await restoreSettings();
    await app.close();
  });

  it('previews working days (weekends excluded) and the balance after', async () => {
    const mon = monday(3);
    const res = await http()
      .post('/api/requests/preview')
      .set('Cookie', karan)
      .send({
        type: 'LEAVE',
        leaveTypeId: casualId,
        startDate: iso(mon),
        endDate: iso(addDays(mon, 6)),
      })
      .expect(200);
    expect(res.body).toMatchObject({
      totalDays: 5,
      canSubmit: true,
      balance: [{ year: Y, allocated: 10, remaining: 10, requested: 5, after: 5 }],
    });
  });

  it('submits leave, moves days into pending, and lists it as editable', async () => {
    const mon = monday(3);
    const before = await balance(casualId, Y);
    const res = await submit(karan, {
      type: 'LEAVE',
      leaveTypeId: casualId,
      startDate: iso(mon),
      endDate: iso(addDays(mon, 1)),
      reason: 'e2e',
    });
    expect(res.status).toBe(201);
    expect(res.body.request).toMatchObject({ status: 'PENDING', totalDays: 2, overBalance: false });
    expect((await balance(casualId, Y)).pending).toBe(before.pending + 2);

    const mine = await http().get('/api/requests/mine').set('Cookie', karan).expect(200);
    expect(mine.body.find((r: { id: string }) => r.id === res.body.request.id)).toMatchObject({
      canEdit: true,
      canCancel: true,
    });
  });

  it('blocks overlapping requests; an employee cannot override', async () => {
    const mon = monday(3);
    const res = await submit(karan, {
      type: 'WFH',
      startDate: iso(addDays(mon, 1)),
      endDate: iso(addDays(mon, 2)),
    });
    expect(res.status).toBe(422);
    expect(res.body.message).toMatch(/already have a request/);

    const preview = await http()
      .post('/api/requests/preview')
      .set('Cookie', karan)
      .send({ type: 'WFH', startDate: iso(addDays(mon, 1)), endDate: iso(addDays(mon, 1)) })
      .expect(200);
    expect(preview.body).toMatchObject({ canSubmit: false, canOverride: false });

    const forced = await submit(karan, {
      type: 'WFH',
      startDate: iso(addDays(mon, 1)),
      endDate: iso(addDays(mon, 1)),
      overrideReason: 'please let me',
    });
    expect(forced.status).toBe(403);
  });

  it('allows two half days on one date in different sessions only', async () => {
    const day = iso(monday(4));
    const am = await submit(karan, {
      type: 'LEAVE',
      leaveTypeId: sickId,
      startDate: day,
      endDate: day,
      isHalfDay: true,
      halfDaySession: 'FIRST_HALF',
    });
    expect(am.status).toBe(201);
    expect(am.body.request.totalDays).toBe(0.5);
    const pm = await submit(karan, {
      type: 'WFH',
      startDate: day,
      endDate: day,
      isHalfDay: true,
      halfDaySession: 'SECOND_HALF',
    });
    expect(pm.status).toBe(201);
    const again = await submit(karan, {
      type: 'WFH',
      startDate: day,
      endDate: day,
      isHalfDay: true,
      halfDaySession: 'FIRST_HALF',
    });
    expect(again.status).toBe(422);
  });

  it('edits a pending request and moves the balance correctly', async () => {
    const mon = monday(5);
    const res = await submit(karan, {
      type: 'LEAVE',
      leaveTypeId: casualId,
      startDate: iso(mon),
      endDate: iso(addDays(mon, 2)),
    });
    const before = await balance(casualId, Y);
    const edited = await http()
      .patch(`/api/requests/${res.body.request.id}`)
      .set('Cookie', karan)
      .send({ endDate: iso(addDays(mon, 4)) })
      .expect(200);
    expect(edited.body.request.totalDays).toBe(5);
    expect((await balance(casualId, Y)).pending).toBe(before.pending + 2);

    // switch it to WFH: the leave pending is released entirely
    await http()
      .patch(`/api/requests/${res.body.request.id}`)
      .set('Cookie', karan)
      .send({ type: 'WFH' })
      .expect(200);
    expect((await balance(casualId, Y)).pending).toBe(before.pending - 3);

    // other people cannot edit it
    await http()
      .patch(`/api/requests/${res.body.request.id}`)
      .set('Cookie', hr)
      .send({ reason: 'x' })
      .expect(403);
  });

  it('refuses edits when allowEditPendingRequest is off', async () => {
    const mon = monday(6);
    const res = await submit(karan, { type: 'WFH', startDate: iso(mon), endDate: iso(mon) });
    await setSetting('allowEditPendingRequest', false);
    await http()
      .patch(`/api/requests/${res.body.request.id}`)
      .set('Cookie', karan)
      .send({ reason: 'x' })
      .expect(403);
    const mine = await http().get('/api/requests/mine').set('Cookie', karan);
    expect(mine.body.find((r: { id: string }) => r.id === res.body.request.id).canEdit).toBe(false);
    await setSetting('allowEditPendingRequest', true);
  });

  it('cancels a pending request and releases its balance', async () => {
    const mon = monday(7);
    const res = await submit(karan, {
      type: 'LEAVE',
      leaveTypeId: casualId,
      startDate: iso(mon),
      endDate: iso(mon),
    });
    const before = await balance(casualId, Y);
    const cancelled = await http()
      .post(`/api/requests/${res.body.request.id}/cancel`)
      .set('Cookie', karan)
      .send({ comment: 'plans changed' })
      .expect(200);
    expect(cancelled.body.status).toBe('CANCELLED');
    expect((await balance(casualId, Y)).pending).toBe(before.pending - 1);
    await http()
      .post(`/api/requests/${res.body.request.id}/cancel`)
      .set('Cookie', karan)
      .send({})
      .expect(409);
  });

  it('enforces the balance, or only warns when enforcement is off', async () => {
    const mon = monday(9);
    const tooLong = {
      type: 'LEAVE',
      leaveTypeId: casualId,
      startDate: iso(mon),
      endDate: iso(addDays(mon, 25)),
    };
    const blocked = await submit(karan, tooLong);
    expect(blocked.status).toBe(422);
    expect(blocked.body.message).toMatch(/Not enough Casual leave/);

    await setSetting('enforceLeaveBalance', false);
    const allowed = await submit(karan, tooLong);
    expect(allowed.status).toBe(201);
    expect(allowed.body.request.overBalance).toBe(true);
    expect(allowed.body.issues).toEqual([
      expect.objectContaining({ code: 'INSUFFICIENT_BALANCE', severity: 'warning' }),
    ]);
    await setSetting('enforceLeaveBalance', true);
  });

  it('accepts past dates (with an info note) unless the setting blocks them', async () => {
    const past = iso(monday(3, PAST_YEAR));
    const ok = await submit(karan, { type: 'WFH', startDate: past, endDate: past });
    expect(ok.status).toBe(201);
    expect(ok.body.issues).toEqual([
      expect.objectContaining({ code: 'PAST_DATE', severity: 'info' }),
    ]);

    await setSetting('allowPastDates', false);
    const pastNext = iso(addDays(monday(3, PAST_YEAR), 1));
    const blocked = await submit(karan, { type: 'WFH', startDate: pastNext, endDate: pastNext });
    expect(blocked.status).toBe(422);
    await setSetting('allowPastDates', true);
  });

  it('splits a cross-year leave across both years', async () => {
    // last weekday of December (Dec 30/31 can fall on a weekend), into the first week of January
    let last = new Date(Date.UTC(Y, 11, 31));
    while (last.getUTCDay() === 0 || last.getUTCDay() === 6) last = addDays(last, -1);
    const start = iso(last);
    const end = `${Y + 1}-01-07`;
    const preview = await http()
      .post('/api/requests/preview')
      .set('Cookie', karan)
      .send({ type: 'LEAVE', leaveTypeId: sickId, startDate: start, endDate: end })
      .expect(200);
    const res = await submit(karan, {
      type: 'LEAVE',
      leaveTypeId: sickId,
      startDate: start,
      endDate: end,
    });
    expect(res.status).toBe(201);
    const byYear = Object.fromEntries(
      (preview.body.byYear as { year: number; days: number }[]).map((b) => [b.year, b.days]),
    );
    expect((await balance(sickId, Y)).pending).toBeGreaterThanOrEqual(byYear[Y]);
    expect((await balance(sickId, Y + 1)).pending).toBe(byYear[Y + 1]);
    expect(byYear[Y] + byYear[Y + 1]).toBe(res.body.request.totalDays);
  });

  it('rejects a range with no working days and validates input', async () => {
    const sat = iso(addDays(monday(8), 5));
    const sun = iso(addDays(monday(8), 6));
    const res = await submit(karan, { type: 'WFH', startDate: sat, endDate: sun });
    expect(res.status).toBe(422);
    expect(res.body.message).toMatch(/no working days/);
    await http()
      .post('/api/requests')
      .set('Cookie', karan)
      .send({ type: 'LEAVE', startDate: 'tomorrow' })
      .expect(400);
  });

  it('warns about the WFH monthly limit without blocking', async () => {
    await setSetting('wfhMonthlyLimit', 1);
    const mon = monday(10);
    const res = await submit(karan, {
      type: 'WFH',
      startDate: iso(mon),
      endDate: iso(addDays(mon, 1)),
    });
    expect(res.status).toBe(201);
    expect(res.body.issues).toEqual([
      expect.objectContaining({ code: 'WFH_LIMIT', severity: 'warning' }),
    ]);
    await setSetting('wfhMonthlyLimit', null);
  });

  it('serves active leave types to everyone, inactive ones only to settings managers', async () => {
    const res = await http().get('/api/leave-types').set('Cookie', karan).expect(200);
    expect(res.body.map((t: { name: string }) => t.name)).toEqual(
      expect.arrayContaining(['Sick', 'Casual', 'Unpaid']),
    );
    await http().get('/api/leave-types?includeInactive=true').set('Cookie', karan).expect(403);
    await http().get('/api/leave-types?includeInactive=true').set('Cookie', admin).expect(200);
  });
});
