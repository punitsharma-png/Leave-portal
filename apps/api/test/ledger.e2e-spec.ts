/**
 * Money-like checks: every request transition must move balance days exactly, including across a
 * year boundary. Uses Karan three years ahead (no other data there) and removes what it creates.
 */
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PrismaService } from '../src/prisma/prisma.service';
import { sessionCookie, useDefaultSettings } from './session';

const Y = new Date().getUTCFullYear() + 3;
const Y2 = Y + 1;

/** First Monday of a month in year Y, as YYYY-MM-DD (never a weekend). */
function monday(month: number): string {
  const d = new Date(Date.UTC(Y, month - 1, 1));
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

interface Snapshot {
  allocated: number;
  carriedForward: number;
  used: number;
  pending: number;
}

describe('Balance ledger (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let karan: string[];
  let hr: string[];
  let karanId = '';
  let casualId = 0;
  let sickId = 0;
  let unpaidId = 0;
  const created: string[] = [];

  const http = () => request(app.getHttpServer());
  const balance = async (leaveTypeId: number, year: number): Promise<Snapshot> => {
    const b = await prisma.leaveBalance.findUnique({
      where: { userId_leaveTypeId_year: { userId: karanId, leaveTypeId, year } },
    });
    return {
      allocated: Number(b?.allocated ?? 10),
      carriedForward: Number(b?.carriedForward ?? 0),
      used: Number(b?.used ?? 0),
      pending: Number(b?.pending ?? 0),
    };
  };
  const both = async (leaveTypeId = casualId) => ({
    y1: await balance(leaveTypeId, Y),
    y2: await balance(leaveTypeId, Y2),
  });
  const submit = async (body: Record<string, unknown>) => {
    const res = await http().post('/api/requests').set('Cookie', karan).send(body);
    if (res.status !== 201) throw new Error(`submit ${res.status}: ${JSON.stringify(res.body)}`);
    created.push(res.body.request.id);
    return res.body.request as { id: string; totalDays: number };
  };
  const decide = (id: string, action: 'approve' | 'reject' | 'reverse', comment = 'ledger test') =>
    http().post(`/api/approvals/${id}/${action}`).set('Cookie', hr).send({ comment }).expect(200);
  /** Days of the request in each year, from the preview (the API's own split). */
  const split = async (body: Record<string, unknown>) => {
    const res = await http()
      .post('/api/requests/preview')
      .set('Cookie', karan)
      .send(body)
      .expect(200);
    const by = new Map<number, number>(
      (res.body.byYear as { year: number; days: number }[]).map((b) => [b.year, b.days]),
    );
    return { y1: by.get(Y) ?? 0, y2: by.get(Y2) ?? 0, total: res.body.totalDays as number };
  };

  let restoreSettings: () => Promise<void> = async () => undefined;
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, { swagger: false });
    await app.init();
    restoreSettings = await useDefaultSettings(app);
    prisma = app.get(PrismaService);
    karan = await sessionCookie(app, 'karan@acme.test', 'Employee@123');
    hr = await sessionCookie(app, 'hr@acme.test', 'Hr@12345');
    karanId = (await prisma.user.findUniqueOrThrow({ where: { email: 'karan@acme.test' } })).id;
    const types = await prisma.leaveType.findMany();
    casualId = types.find((t) => t.name === 'Casual')?.id ?? 0;
    sickId = types.find((t) => t.name === 'Sick')?.id ?? 0;
    unpaidId = types.find((t) => t.name === 'Unpaid')?.id ?? 0;
  });

  afterAll(async () => {
    await prisma.approval.deleteMany({ where: { requestId: { in: created } } });
    await prisma.auditLog.deleteMany({ where: { entityId: { in: created } } });
    await prisma.request.deleteMany({ where: { id: { in: created } } });
    await prisma.leaveBalance.deleteMany({ where: { userId: karanId, year: { in: [Y, Y2] } } });
    await restoreSettings();
    await app.close();
  });

  it('cross-year leave: apply -> edit -> approve -> reverse moves each year exactly', async () => {
    const body = {
      type: 'LEAVE',
      leaveTypeId: casualId,
      startDate: `${Y}-12-28`,
      endDate: `${Y2}-01-05`,
    };
    const days = await split(body);
    expect(days.y1).toBeGreaterThan(0);
    expect(days.y2).toBeGreaterThan(0);
    expect(days.y1 + days.y2).toBe(days.total);

    const start = await both();
    const req = await submit(body);
    expect(req.totalDays).toBe(days.total);
    let now = await both();
    expect(now.y1.pending).toBe(start.y1.pending + days.y1);
    expect(now.y2.pending).toBe(start.y2.pending + days.y2);

    // edit: move the end back into the first year -> the second year's pending is released
    const editedBody = { ...body, endDate: `${Y}-12-31` };
    const edited = await split({ ...editedBody, requestId: req.id });
    await http()
      .patch(`/api/requests/${req.id}`)
      .set('Cookie', karan)
      .send({ endDate: `${Y}-12-31` })
      .expect(200);
    now = await both();
    expect(edited.y2).toBe(0);
    expect(now.y1.pending).toBe(start.y1.pending + edited.y1);
    expect(now.y2.pending).toBe(start.y2.pending);

    // approve: pending -> used in the right year
    await decide(req.id, 'approve');
    now = await both();
    expect(now.y1).toMatchObject({ pending: start.y1.pending, used: start.y1.used + edited.y1 });
    expect(now.y2).toMatchObject({ pending: start.y2.pending, used: start.y2.used });

    // reverse: refund used
    await decide(req.id, 'reverse');
    now = await both();
    expect(now).toEqual(start);
  });

  it('cross-year reject and cancel release every pending day in both years', async () => {
    const body = {
      type: 'LEAVE',
      leaveTypeId: sickId,
      startDate: `${Y}-12-29`,
      endDate: `${Y2}-01-02`,
    };
    const start = await both(sickId);
    const a = await submit(body);
    await decide(a.id, 'reject');
    expect(await both(sickId)).toEqual(start);

    const b = await submit(body);
    const during = await both(sickId);
    expect(during.y1.pending + during.y2.pending).toBe(
      start.y1.pending + start.y2.pending + b.totalDays,
    );
    await http().post(`/api/requests/${b.id}/cancel`).set('Cookie', karan).send({}).expect(200);
    expect(await both(sickId)).toEqual(start);
  });

  it('half days count 0.5 through the whole lifecycle', async () => {
    const start = await balance(casualId, Y);
    const req = await submit({
      type: 'LEAVE',
      leaveTypeId: casualId,
      startDate: monday(6),
      endDate: monday(6),
      isHalfDay: true,
      halfDaySession: 'SECOND_HALF',
    });
    expect(req.totalDays).toBe(0.5);
    expect((await balance(casualId, Y)).pending).toBe(start.pending + 0.5);
    await decide(req.id, 'approve');
    expect(await balance(casualId, Y)).toMatchObject({
      pending: start.pending,
      used: start.used + 0.5,
    });
    await decide(req.id, 'reverse');
    expect(await balance(casualId, Y)).toEqual(start);
  });

  it('Unpaid and WFH across the year boundary never touch any balance', async () => {
    const before = await prisma.leaveBalance.findMany({
      where: { userId: karanId },
      orderBy: { id: 'asc' },
    });
    const unpaid = await submit({
      type: 'LEAVE',
      leaveTypeId: unpaidId,
      startDate: `${Y}-12-28`,
      endDate: `${Y2}-01-05`,
    });
    await decide(unpaid.id, 'approve');
    await decide(unpaid.id, 'reverse');
    const wfh = await submit({ type: 'WFH', startDate: `${Y}-12-30`, endDate: `${Y2}-01-01` });
    await decide(wfh.id, 'approve');
    await decide(wfh.id, 'reverse');
    const after = await prisma.leaveBalance.findMany({
      where: { userId: karanId },
      orderBy: { id: 'asc' },
    });
    // nothing changed for Sick/Casual, and no Unpaid rows were ever created
    expect(after.filter((b) => before.some((x) => x.id === b.id))).toEqual(before);
    expect(after.filter((b) => b.leaveTypeId === unpaidId)).toEqual([]);
  });

  it('a request can only move once from each state (no double approve, reverse or cancel)', async () => {
    const start = await balance(casualId, Y);
    const req = await submit({
      type: 'LEAVE',
      leaveTypeId: casualId,
      startDate: monday(7),
      endDate: monday(7),
    });
    await decide(req.id, 'approve');
    await http().post(`/api/approvals/${req.id}/approve`).set('Cookie', hr).send({}).expect(409);
    await http()
      .post(`/api/approvals/${req.id}/reject`)
      .set('Cookie', hr)
      .send({ comment: 'late' })
      .expect(409);
    await decide(req.id, 'reverse');
    await http()
      .post(`/api/approvals/${req.id}/reverse`)
      .set('Cookie', hr)
      .send({ comment: 'again' })
      .expect(409);
    await http().post(`/api/requests/${req.id}/cancel`).set('Cookie', karan).send({}).expect(409);
    expect(await balance(casualId, Y)).toEqual(start);
  });

  it('after everything, every stored balance still equals its requests', async () => {
    const rows = await prisma.leaveBalance.findMany({
      where: { userId: karanId, year: { in: [Y, Y2] } },
    });
    for (const b of rows) {
      const remaining =
        Number(b.allocated) + Number(b.carriedForward) - Number(b.used) - Number(b.pending);
      expect(Number(b.pending)).toBeGreaterThanOrEqual(0);
      expect(Number(b.used)).toBeGreaterThanOrEqual(0);
      expect(remaining).toBe(Number(b.allocated) + Number(b.carriedForward)); // all reversed / released
    }
  });
});
