/**
 * Runs against the real seeded database. Every holiday it creates is removed again,
 * which also reverses the recalculation, so the data is left as it was found.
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

describe('Holidays + calendar (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let hr: string[];
  let employee: string[];

  const login = async (email: string, password: string): Promise<string[]> =>
    (
      await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ email, password })
        .expect(200)
    ).get('Set-Cookie') ?? [];

  let restoreSettings: () => Promise<void> = async () => undefined;
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, { swagger: false });
    await app.init();
    restoreSettings = await useDefaultSettings(app);
    prisma = app.get(PrismaService);
    hr = await login('hr@acme.test', 'Hr@12345');
    employee = await login('rohan@acme.test', 'Employee@123');
  });

  afterAll(async () => {
    await restoreSettings();
    await app.close();
  });

  const http = () => request(app.getHttpServer());
  const year = (): number => new Date().getUTCFullYear();

  async function deleteHoliday(id: number): Promise<void> {
    await http().delete(`/api/holidays/${id}`).set('Cookie', hr).expect(200);
  }

  it('lets employees read holidays but not change them', async () => {
    const res = await http().get('/api/holidays').set('Cookie', employee).expect(200);
    expect(res.body.length).toBeGreaterThan(0);
    await http()
      .post('/api/holidays')
      .set('Cookie', employee)
      .send({ date: `${year()}-11-11`, name: 'Nope' })
      .expect(403);
  });

  it('rejects a duplicate holiday date', async () => {
    const [existing] = (await http().get('/api/holidays').set('Cookie', hr)).body as {
      date: string;
    }[];
    await http()
      .post('/api/holidays')
      .set('Cookie', hr)
      .send({ date: existing.date, name: 'Dup' })
      .expect(409);
  });

  it('recalculates a pending leave and its balance when a holiday is added, and back when removed', async () => {
    const pending = await prisma.request.findFirstOrThrow({
      where: { status: 'PENDING', type: 'LEAVE', isHalfDay: false, user: { empCode: 'EMP004' } },
    });
    const balanceKey = {
      userId_leaveTypeId_year: {
        userId: pending.userId,
        leaveTypeId: pending.leaveTypeId ?? 0,
        year: pending.startDate.getUTCFullYear(),
      },
    };
    const daysBefore = Number(pending.totalDays);
    const pendingBefore = Number(
      (await prisma.leaveBalance.findUniqueOrThrow({ where: balanceKey })).pending,
    );

    const created = await http()
      .post('/api/holidays')
      .set('Cookie', hr)
      .send({ date: toIsoDate(pending.startDate), name: 'E2E holiday' })
      .expect(201);
    expect(created.body.impact.recalculated).toEqual([
      expect.objectContaining({
        requestId: pending.id,
        fromDays: daysBefore,
        toDays: daysBefore - 1,
      }),
    ]);
    expect(
      Number((await prisma.request.findUniqueOrThrow({ where: { id: pending.id } })).totalDays),
    ).toBe(daysBefore - 1);
    expect(
      Number((await prisma.leaveBalance.findUniqueOrThrow({ where: balanceKey })).pending),
    ).toBe(pendingBefore - 1);

    await deleteHoliday(created.body.holiday.id);
    expect(
      Number((await prisma.request.findUniqueOrThrow({ where: { id: pending.id } })).totalDays),
    ).toBe(daysBefore);
    expect(
      Number((await prisma.leaveBalance.findUniqueOrThrow({ where: balanceKey })).pending),
    ).toBe(pendingBefore);
  });

  it('keeps approved requests unchanged and reports them to HR', async () => {
    const approved = await prisma.request.findFirstOrThrow({
      where: { status: 'APPROVED', type: 'LEAVE', isHalfDay: false, user: { empCode: 'EMP003' } },
      orderBy: { startDate: 'asc' }, // well before any pending request, so nothing is recalculated
    });
    const created = await http()
      .post('/api/holidays')
      .set('Cookie', hr)
      .send({ date: toIsoDate(approved.startDate), name: 'E2E holiday 2' })
      .expect(201);
    expect(created.body.impact.recalculated).toEqual([]);
    expect(created.body.impact.approvedUnchanged).toEqual(
      expect.arrayContaining([expect.objectContaining({ requestId: approved.id })]),
    );
    const after = await prisma.request.findUniqueOrThrow({ where: { id: approved.id } });
    expect(Number(after.totalDays)).toBe(Number(approved.totalDays));
    await deleteHoliday(created.body.holiday.id);
  });

  it('previews an upload without saving, then confirms it', async () => {
    const y = year();
    const file = Buffer.from(
      `date,name\n${y}-01-26,Republic Day\n${y}-11-11,E2E Upload Day\n${y}-02-30,Broken\n`,
    );
    const preview = await http()
      .post('/api/holidays/upload/preview')
      .set('Cookie', hr)
      .field('year', String(y))
      .field('mode', 'add')
      .attach('file', file, 'holidays.csv')
      .expect(200);
    expect(preview.body.summary).toMatchObject({ total: 3, errors: 1, new: 1, unchanged: 1 });
    expect(await prisma.holiday.count({ where: { name: 'E2E Upload Day' } })).toBe(0);

    // Confirming rows that still contain an error is refused.
    await http()
      .post('/api/holidays/upload/confirm')
      .set('Cookie', hr)
      .send({ year: y, mode: 'add', rows: [{ date: `${y}-02-30`, name: 'Broken' }] })
      .expect(400);

    const confirmed = await http()
      .post('/api/holidays/upload/confirm')
      .set('Cookie', hr)
      .send({
        year: y,
        mode: 'add',
        rows: [
          { date: `${y}-01-26`, name: 'Republic Day' },
          { date: `${y}-11-11`, name: 'E2E Upload Day' },
        ],
      })
      .expect(200);
    expect(confirmed.body).toMatchObject({ created: 1, unchanged: 1, removed: 0 });

    const added = await prisma.holiday.findFirstOrThrow({ where: { name: 'E2E Upload Day' } });
    await deleteHoliday(added.id);
  });

  it('serves the template as CSV and XLSX', async () => {
    const csv = await http().get('/api/holidays/template').set('Cookie', hr).expect(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.text.split('\r\n')[0]).toBe('date,name');
    const xlsx = await http()
      .get('/api/holidays/template?format=xlsx')
      .set('Cookie', hr)
      .expect(200);
    expect(xlsx.headers['content-disposition']).toMatch(/\.xlsx/);
  });

  it('returns the month calendar with weekends, holidays and approved entries', async () => {
    const today = await prisma.request.findFirstOrThrow({
      where: { status: 'APPROVED', user: { empCode: 'EMP001' }, type: 'LEAVE' },
      orderBy: { startDate: 'desc' },
    });
    const month = toIsoDate(today.startDate).slice(0, 7);
    const res = await http()
      .get(`/api/calendar?month=${month}`)
      .set('Cookie', employee)
      .expect(200);

    const days = res.body.days as {
      date: string;
      isWeekend: boolean;
      holiday: unknown;
      entries: { requestId: string; isMine: boolean }[];
    }[];
    const lastDay = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0));
    expect(days).toHaveLength(lastDay.getUTCDate());
    const day = days.find((d) => d.date === toIsoDate(today.startDate));
    expect(day?.entries).toEqual(
      expect.arrayContaining([expect.objectContaining({ requestId: today.id, isMine: true })]),
    );
    expect(days.filter((d) => d.isWeekend).every((d) => d.entries.length === 0)).toBe(true);

    // A day after the leave never lists it (ranges are inclusive, not open-ended).
    const next = days.find((d) => d.date === toIsoDate(addDays(today.endDate, 1)));
    expect(next?.entries.some((e) => e.requestId === today.id) ?? false).toBe(false);

    await http().get('/api/calendar?month=2026-13').set('Cookie', employee).expect(400);
  });
});
