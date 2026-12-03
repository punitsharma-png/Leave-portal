/** Attendance: the server clock is the only clock. Removes the records it creates. */
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { todayInTimezone } from '../src/common/dates';
import { PrismaService } from '../src/prisma/prisma.service';
import { SettingsService } from '../src/settings/settings.service';
import { sessionCookie, useDefaultSettings } from './session';

const EMPLOYEE = 'rohan@acme.test';

describe('Attendance (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let employee: string[];
  let userId = '';
  let restoreSettings: () => Promise<void> = async () => undefined;

  const http = () => request(app.getHttpServer());
  const today = () => todayInTimezone(app.get(SettingsService).get('companyTimezone'));

  async function removeTodaysRecord(): Promise<void> {
    const rows = await prisma.attendanceRecord.findMany({
      where: { userId, date: today() },
      select: { id: true },
    });
    const ids = rows.map((r) => r.id);
    await prisma.auditLog.deleteMany({
      where: { entityType: 'AttendanceRecord', entityId: { in: ids } },
    });
    await prisma.attendanceRecord.deleteMany({ where: { id: { in: ids } } });
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, { swagger: false });
    await app.init();
    restoreSettings = await useDefaultSettings(app);
    prisma = app.get(PrismaService);
    userId = (await prisma.user.findUniqueOrThrow({ where: { email: EMPLOYEE } })).id;
    employee = await sessionCookie(app, EMPLOYEE, 'Employee@123');
    // Only dummy data lives here: today's row for this test employee is cleared first.
    await removeTodaysRecord();
  });

  afterAll(async () => {
    await removeTodaysRecord();
    await restoreSettings();
    await app.close();
  });

  it('/today carries the server clock as an ISO UTC string, close to the real time', async () => {
    const before = Date.now();
    const res = await http().get('/api/attendance/today').set('Cookie', employee).expect(200);
    expect(res.body.serverNow).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    const skew = Math.abs(new Date(res.body.serverNow as string).getTime() - before);
    expect(skew).toBeLessThan(5_000);
    expect(res.body.record).toBeNull();
  });

  it('refuses a time sent by the client, in check-in and check-out', async () => {
    for (const path of ['check-in', 'check-out']) {
      for (const body of [
        { checkInAt: '2020-01-01T00:00:00Z' },
        { checkOutAt: '2030-01-01T00:00:00Z' },
        { time: '23:59' },
        { date: '2030-01-01' },
        { now: Date.now() },
      ]) {
        await http().post(`/api/attendance/${path}`).set('Cookie', employee).send(body).expect(400);
      }
    }
    expect(await prisma.attendanceRecord.count({ where: { userId, date: today() } })).toBe(0);
  });

  it('stamps check-in and check-out from the server clock, in UTC, on the IST day', async () => {
    const before = Date.now();
    const inRes = await http()
      .post('/api/attendance/check-in')
      .set('Cookie', employee)
      .send({ locationStatus: 'UNAVAILABLE' })
      .expect(200);
    expect(inRes.body.checkInAt).toMatch(/Z$/);
    expect(Math.abs(new Date(inRes.body.checkInAt as string).getTime() - before)).toBeLessThan(
      5_000,
    );
    expect(inRes.body.date).toBe(today().toISOString().slice(0, 10));

    // A second check-in is refused, and a client time on the way out is still refused.
    await http().post('/api/attendance/check-in').set('Cookie', employee).send({}).expect(409);
    await http()
      .post('/api/attendance/check-out')
      .set('Cookie', employee)
      .send({ checkOutAt: '2030-01-01T00:00:00Z' })
      .expect(400);

    const outRes = await http()
      .post('/api/attendance/check-out')
      .set('Cookie', employee)
      .send({ locationStatus: 'UNAVAILABLE' })
      .expect(200);
    expect(outRes.body.checkOutAt).toMatch(/Z$/);
    expect(new Date(outRes.body.checkOutAt as string).getTime()).toBeGreaterThanOrEqual(
      new Date(inRes.body.checkInAt as string).getTime(),
    );
    await http().post('/api/attendance/check-out').set('Cookie', employee).send({}).expect(409);

    const stored = await prisma.attendanceRecord.findFirstOrThrow({
      where: { userId, date: today() },
    });
    expect(stored.checkInAt.toISOString()).toBe(inRes.body.checkInAt);
    expect(stored.checkOutAt?.toISOString()).toBe(outRes.body.checkOutAt);
  });

  it('/today then returns the record and the requirement for the day', async () => {
    const res = await http().get('/api/attendance/today').set('Cookie', employee).expect(200);
    expect(res.body.record.checkOutAt).toMatch(/Z$/);
    expect(typeof res.body.requiredMinutes).toBe('number');
  });

  it('/mine reports the month by the company calendar', async () => {
    const month = today().toISOString().slice(0, 7);
    const res = await http()
      .get(`/api/attendance/mine?month=${month}`)
      .set('Cookie', employee)
      .expect(200);
    expect(res.body.month).toBe(month);
    for (const r of res.body.records as { date: string; checkInAt: string }[]) {
      expect(r.date.startsWith(month)).toBe(true);
      expect(r.checkInAt).toMatch(/Z$/);
    }
  });

  it('/calendar marks today COMPLETE after check-out and only returns the caller own days', async () => {
    const month = today().toISOString().slice(0, 7);
    const iso = today().toISOString().slice(0, 10);
    const res = await http()
      .get(`/api/attendance/calendar?month=${month}`)
      .set('Cookie', employee)
      .expect(200);
    expect(res.body.month).toBe(month);
    expect(res.body.today).toBe(iso);
    const days = res.body.days as { date: string; state: string }[];
    expect(days.find((d) => d.date === iso)?.state).toBe('COMPLETE');
    expect(days.every((d) => d.date.startsWith(month) && d.date <= iso)).toBe(true);
  });

  it('/calendar marks today IN_PROGRESS with the check-in time, then MISSING_CHECKOUT on a past day', async () => {
    const stored = await prisma.attendanceRecord.findFirstOrThrow({
      where: { userId, date: today() },
    });
    await prisma.attendanceRecord.update({ where: { id: stored.id }, data: { checkOutAt: null } });
    const iso = today().toISOString().slice(0, 10);
    const month = iso.slice(0, 7);
    let res = await http()
      .get(`/api/attendance/calendar?month=${month}`)
      .set('Cookie', employee)
      .expect(200);
    let day = (res.body.days as { date: string; state: string; checkInAt: string | null }[]).find(
      (d) => d.date === iso,
    );
    expect(day?.state).toBe('IN_PROGRESS');
    expect(day?.checkInAt).toBe(stored.checkInAt.toISOString());

    // the same record, seen from a later day, is a missing check-out (an earlier month too)
    const past = new Date(`${iso}T00:00:00Z`);
    past.setUTCFullYear(past.getUTCFullYear() - 1);
    await prisma.attendanceRecord.update({ where: { id: stored.id }, data: { date: past } });
    const pastIso = past.toISOString().slice(0, 10);
    res = await http()
      .get(`/api/attendance/calendar?month=${pastIso.slice(0, 7)}`)
      .set('Cookie', employee)
      .expect(200);
    day = (res.body.days as { date: string; state: string; checkInAt: string | null }[]).find(
      (d) => d.date === pastIso,
    );
    expect(day?.state).toBe('MISSING_CHECKOUT');
    expect(day?.checkInAt).toBeNull();
    await prisma.attendanceRecord.update({ where: { id: stored.id }, data: { date: today() } });
  });

  it('/calendar needs the attendance permission and a valid month', async () => {
    await http().get('/api/attendance/calendar').expect(401);
    await http().get('/api/attendance/calendar?month=nope').set('Cookie', employee).expect(400);
  });
});
