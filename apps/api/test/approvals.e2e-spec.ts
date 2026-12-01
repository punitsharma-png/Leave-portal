/**
 * Approvals module against the real seeded database. Works two years ahead (plus one past date),
 * and removes every request, balance row, user and role it creates.
 */
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { addDays, toIsoDate } from '../src/common/dates';
import { PrismaService } from '../src/prisma/prisma.service';
import { sessionCookie, useDefaultSettings } from './session';

const Y = new Date().getUTCFullYear() + 2;
const PAST_YEAR = 2020;
const TEMP_EMAILS = ['e2e-lead@acme.test', 'e2e-admin2@acme.test', 'e2e-admin-emp@acme.test'];

function monday(month: number, year = Y): Date {
  let date = new Date(Date.UTC(year, month - 1, 1));
  while (date.getUTCDay() !== 1) date = addDays(date, 1);
  return date;
}
const iso = (date: Date): string => toIsoDate(date);

describe('Approvals (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const cookies: Record<string, string[]> = {};
  const ids: Record<string, string> = {};
  let casualId: number;
  const created: string[] = [];

  const http = () => request(app.getHttpServer());
  const login = (email: string, password: string): Promise<string[]> =>
    sessionCookie(app, email, password);

  async function submit(who: string, body: Record<string, unknown>) {
    const res = await http()
      .post('/api/requests')
      .set('Cookie', cookies[who])
      .send(body)
      .expect(201);
    created.push(res.body.request.id);
    return res.body.request as { id: string; totalDays: number };
  }

  async function balance(userId: string, year: number) {
    const b = await prisma.leaveBalance.findUnique({
      where: { userId_leaveTypeId_year: { userId, leaveTypeId: casualId, year } },
    });
    return { pending: Number(b?.pending ?? 0), used: Number(b?.used ?? 0) };
  }

  const act = (
    who: string,
    id: string,
    action: 'approve' | 'reject' | 'reverse',
    body: object = {},
  ) => http().post(`/api/approvals/${id}/${action}`).set('Cookie', cookies[who]).send(body);

  let restoreSettings: () => Promise<void> = async () => undefined;
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, { swagger: false });
    await app.init();
    restoreSettings = await useDefaultSettings(app);
    prisma = app.get(PrismaService);

    await prisma.user.deleteMany({ where: { email: { in: TEMP_EMAILS } } });
    cookies.karan = await login('karan@acme.test', 'Employee@123');
    cookies.hr = await login('hr@acme.test', 'Hr@12345');
    cookies.admin = await login('admin@acme.test', 'Admin@123');
    cookies.priya = await login('priya@acme.test', 'Employee@123'); // HR person's employee account
    cookies.rohan = await login('rohan@acme.test', 'Employee@123');
    cookies.meera = await login('meera@acme.test', 'Employee@123');
    for (const [key, email] of [
      ['karan', 'karan@acme.test'],
      ['hr', 'hr@acme.test'],
      ['admin', 'admin@acme.test'],
      ['priya', 'priya@acme.test'],
      ['rohan', 'rohan@acme.test'],
      ['meera', 'meera@acme.test'],
    ]) {
      ids[key] = (await prisma.user.findUniqueOrThrow({ where: { email } })).id;
    }
    casualId = (await prisma.leaveType.findUniqueOrThrow({ where: { name: 'Casual' } })).id;
  });

  afterAll(async () => {
    const tempUsers = await prisma.user.findMany({ where: { email: { in: TEMP_EMAILS } } });
    const tempIds = tempUsers.map((u) => u.id);
    await prisma.approval.deleteMany({ where: { requestId: { in: created } } });
    await prisma.auditLog.deleteMany({
      where: { OR: [{ entityId: { in: created } }, { actorId: { in: tempIds } }] },
    });
    await prisma.request.deleteMany({ where: { id: { in: created } } });
    await prisma.leaveBalance.deleteMany({
      where: {
        OR: [
          { userId: { in: Object.values(ids) }, year: { in: [PAST_YEAR, Y, Y + 1] } },
          { userId: { in: tempIds } },
        ],
      },
    });
    await prisma.user.updateMany({
      where: { linkedUserId: { in: tempIds } },
      data: { linkedUserId: null },
    });
    await prisma.user.deleteMany({ where: { id: { in: tempIds } } });
    await prisma.role.deleteMany({ where: { name: 'E2E_LEAD' } });
    await restoreSettings();
    await app.close();
  });

  it('is closed to employees', async () => {
    await http().get('/api/approvals').set('Cookie', cookies.karan).expect(403);
  });

  it('approves: pending becomes used, with an Approval row and audit entry', async () => {
    const mon = monday(2);
    const req = await submit('karan', {
      type: 'LEAVE',
      leaveTypeId: casualId,
      startDate: iso(mon),
      endDate: iso(addDays(mon, 2)),
    });
    const before = await balance(ids.karan, Y);

    const list = await http().get('/api/approvals?q=Karan').set('Cookie', cookies.hr).expect(200);
    const card = list.body.find((r: { id: string }) => r.id === req.id);
    expect(card).toMatchObject({ balance: [{ year: Y, remaining: 7 }], selfApproval: false }); // 10 - 3 pending

    const res = await act('hr', req.id, 'approve', { comment: 'Enjoy' }).expect(200);
    expect(res.body).toMatchObject({ status: 'APPROVED', decision: { comments: 'Enjoy' } });
    expect(await balance(ids.karan, Y)).toEqual({
      pending: before.pending - 3,
      used: before.used + 3,
    });
    expect(await prisma.approval.count({ where: { requestId: req.id, status: 'APPROVED' } })).toBe(
      1,
    );
    expect(
      await prisma.auditLog.count({ where: { entityId: req.id, action: 'request.approved' } }),
    ).toBe(1);

    await act('admin', req.id, 'approve').expect(409);
  });

  it('can never decide the same request twice, even concurrently', async () => {
    const mon = monday(3);
    const req = await submit('karan', {
      type: 'LEAVE',
      leaveTypeId: casualId,
      startDate: iso(mon),
      endDate: iso(mon),
    });
    const before = await balance(ids.karan, Y);
    const results = await Promise.all([
      act('hr', req.id, 'approve'),
      act('admin', req.id, 'approve'),
      act('admin', req.id, 'reject', { comment: 'race' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect(await prisma.approval.count({ where: { requestId: req.id } })).toBe(1);
    const after = await balance(ids.karan, Y);
    expect(after.pending).toBe(before.pending - 1);
    expect(after.pending + after.used).toBe(
      before.pending + before.used - (results.some((r) => r.body.status === 'REJECTED') ? 1 : 0),
    );
  });

  it('rejects with a required comment and releases pending', async () => {
    const mon = monday(4);
    const req = await submit('karan', {
      type: 'LEAVE',
      leaveTypeId: casualId,
      startDate: iso(mon),
      endDate: iso(mon),
    });
    const before = await balance(ids.karan, Y);
    await act('hr', req.id, 'reject', {}).expect(400);
    await act('hr', req.id, 'reject', { comment: 'Release week' }).expect(200);
    expect((await balance(ids.karan, Y)).pending).toBe(before.pending - 1);

    const mine = await http().get('/api/requests/mine').set('Cookie', cookies.karan);
    expect(mine.body.find((r: { id: string }) => r.id === req.id)).toMatchObject({
      status: 'REJECTED',
      decision: { comments: 'Release week', approver: { name: 'Priya Sharma' } },
    });
  });

  it('reverses an approved request and refunds the used days', async () => {
    const mon = monday(5);
    const req = await submit('karan', {
      type: 'LEAVE',
      leaveTypeId: casualId,
      startDate: iso(mon),
      endDate: iso(addDays(mon, 1)),
    });
    await act('hr', req.id, 'approve').expect(200);
    const before = await balance(ids.karan, Y);

    // employees cannot cancel an approved request
    await http()
      .post(`/api/requests/${req.id}/cancel`)
      .set('Cookie', cookies.karan)
      .send({ comment: 'x' })
      .expect(403);
    await act('hr', req.id, 'reverse', {}).expect(400);
    const res = await act('hr', req.id, 'reverse', { comment: 'Trip cancelled' }).expect(200);
    expect(res.body.status).toBe('CANCELLED');
    expect((await balance(ids.karan, Y)).used).toBe(before.used - 2);
    await act('hr', req.id, 'reverse', { comment: 'again' }).expect(409);
  });

  it('counts an approved past-dated leave as used immediately', async () => {
    const past = iso(monday(3, PAST_YEAR));
    const req = await submit('karan', {
      type: 'LEAVE',
      leaveTypeId: casualId,
      startDate: past,
      endDate: past,
    });
    await act('hr', req.id, 'approve').expect(200);
    expect(await balance(ids.karan, PAST_YEAR)).toEqual({ pending: 0, used: 1 });
  });

  it("routes HR's own leave (linked employee account) to Admin only, and blocks the HR person", async () => {
    const mon = monday(7);
    const req = await submit('priya', { type: 'WFH', startDate: iso(mon), endDate: iso(mon) });

    const hrList = await http().get('/api/approvals').set('Cookie', cookies.hr).expect(200);
    expect(hrList.body.some((r: { id: string }) => r.id === req.id)).toBe(false);
    const adminList = await http().get('/api/approvals').set('Cookie', cookies.admin).expect(200);
    expect(adminList.body.some((r: { id: string }) => r.id === req.id)).toBe(true);

    const own = await act('hr', req.id, 'approve').expect(403);
    expect(own.body.message).toBe('You cannot decide a request from your own linked account');
    await act('admin', req.id, 'approve').expect(200);
  });

  it('blocks a linked account even when routing would allow its role', async () => {
    const mon = monday(7, Y + 1);
    const req = await submit('priya', { type: 'WFH', startDate: iso(mon), endDate: iso(mon) });
    const routing = await http().get('/api/settings').set('Cookie', cookies.admin).expect(200);
    const original = routing.body.approvalRouting;
    await http()
      .patch('/api/settings/approvalRouting')
      .set('Cookie', cookies.admin)
      .send({ value: { ...original, LINKED_HR: ['ADMIN', 'HR'] } })
      .expect(200);
    try {
      await act('hr', req.id, 'approve').expect(403);
    } finally {
      await http()
        .patch('/api/settings/approvalRouting')
        .set('Cookie', cookies.admin)
        .send({ value: original })
        .expect(200);
    }
  });

  it("sole-Admin fallback for the Admin's own linked account: flagged, and only when allowed", async () => {
    const employeeRole = await prisma.role.findUniqueOrThrow({ where: { name: 'EMPLOYEE' } });
    const own = await prisma.user.create({
      data: {
        empCode: 'E2E-ADM-EMP',
        name: 'Aarav Mehta (employee)',
        email: TEMP_EMAILS[2],
        passwordHash: await bcrypt.hash('Self@1234', 4),
        roleId: employeeRole.id,
      },
    });
    await prisma.user.update({ where: { id: ids.admin }, data: { linkedUserId: own.id } });
    cookies.adminEmp = await login(TEMP_EMAILS[2], 'Self@1234');
    try {
      const mon = monday(8);
      const req = await submit('adminEmp', {
        type: 'WFH',
        startDate: iso(mon),
        endDate: iso(mon),
      });
      await act('hr', req.id, 'approve').expect(403); // LINKED_ADMIN: Admin only

      // a second active Admin exists -> the same person may not decide it
      const adminRole = await prisma.role.findUniqueOrThrow({ where: { name: 'ADMIN' } });
      const second = await prisma.user.create({
        data: {
          empCode: 'E2E-ADM2',
          name: 'Second Admin',
          email: TEMP_EMAILS[1],
          passwordHash: await bcrypt.hash('x', 4),
          roleId: adminRole.id,
        },
      });
      const blocked = await act('admin', req.id, 'approve').expect(403);
      expect(blocked.body.message).toBe('You cannot decide a request from your own linked account');
      let list = await http().get('/api/approvals').set('Cookie', cookies.admin).expect(200);
      expect(list.body.some((r: { id: string }) => r.id === req.id)).toBe(false);

      // sole Admin, but the fallback is switched off -> still blocked
      await prisma.user.update({ where: { id: second.id }, data: { isActive: false } });
      await http()
        .patch('/api/settings/allowSoleAdminSelfApproval')
        .set('Cookie', cookies.admin)
        .send({ value: false })
        .expect(200);
      await act('admin', req.id, 'approve').expect(403);
      await http()
        .patch('/api/settings/allowSoleAdminSelfApproval')
        .set('Cookie', cookies.admin)
        .send({ value: true })
        .expect(200);

      // sole Admin with the fallback on -> allowed, flagged in the list and the audit log
      list = await http().get('/api/approvals').set('Cookie', cookies.admin).expect(200);
      expect(list.body.find((r: { id: string }) => r.id === req.id)).toMatchObject({
        selfApproval: true,
      });
      await act('admin', req.id, 'approve').expect(200);
      const log = await prisma.auditLog.findFirst({
        where: { entityId: req.id, action: 'request.approved' },
      });
      expect(log?.metadata).toMatchObject({
        selfApproval: true,
        note: 'self-approved, no other approver',
      });
    } finally {
      await prisma.user.update({ where: { id: ids.admin }, data: { linkedUserId: null } });
    }
  });

  it('users of custom roles (no staff link) use the EMPLOYEE routing group', async () => {
    const role = await prisma.role.create({
      data: {
        name: 'E2E_LEAD',
        permissions: ['dashboard.view', 'leave.apply', 'request.view_own'],
      },
    });
    const lead = await prisma.user.create({
      data: {
        empCode: 'E2E-LEAD',
        name: 'Lead Person',
        email: TEMP_EMAILS[0],
        passwordHash: await bcrypt.hash('Lead@1234', 4),
        roleId: role.id,
      },
    });
    cookies.lead = await login(TEMP_EMAILS[0], 'Lead@1234');
    const mon = monday(9);
    const req = await submit('lead', { type: 'WFH', startDate: iso(mon), endDate: iso(mon) });
    const list = await http().get('/api/approvals').set('Cookie', cookies.hr).expect(200);
    expect(list.body.some((r: { id: string }) => r.id === req.id)).toBe(true);
    await act('hr', req.id, 'approve').expect(200);
    expect(lead.id).toBeDefined();
  });

  it('filters the list and shows teammates already away', async () => {
    const mon = monday(10);
    const rohan = await submit('rohan', {
      type: 'LEAVE',
      leaveTypeId: casualId,
      startDate: iso(mon),
      endDate: iso(mon),
    });
    await act('admin', rohan.id, 'approve').expect(200);
    const meera = await submit('meera', { type: 'WFH', startDate: iso(mon), endDate: iso(mon) });

    const res = await http()
      .get(`/api/approvals?department=Engineering&type=WFH&from=${iso(mon)}&to=${iso(mon)}`)
      .set('Cookie', cookies.admin)
      .expect(200);
    const card = res.body.find((r: { id: string }) => r.id === meera.id);
    expect(card.teamAway).toMatchObject({
      onLeave: 1,
      departmentSize: 2,
      warning: false,
      people: [{ name: 'Rohan Verma', type: 'LEAVE' }],
    });
    expect(
      res.body.every(
        (r: { type: string; user: { department: string } }) =>
          r.type === 'WFH' && r.user.department === 'Engineering',
      ),
    ).toBe(true);

    const approved = await http()
      .get('/api/approvals?status=APPROVED&q=Rohan')
      .set('Cookie', cookies.admin)
      .expect(200);
    expect(approved.body.some((r: { id: string }) => r.id === rohan.id)).toBe(true);
    await http()
      .get('/api/approvals?from=2026-12-10&to=2026-12-01')
      .set('Cookie', cookies.admin)
      .expect(400);
  });
});
