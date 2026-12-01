/** Users, roles assignment and balance adjustments. Removes the user it creates. */
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { AuthService } from '../src/auth/auth.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { useDefaultSettings } from './session';

const EMAIL = 'e2e-newhire@acme.test';

describe('Users (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let admin: string[];
  let hr: string[];
  let employee: string[];
  let createdId = '';
  // Direct service calls for extra login checks: HTTP logins are rate-limited to 5/min.
  let auth: AuthService;

  const http = () => request(app.getHttpServer());
  const login = (email: string, password: string) =>
    http().post('/api/auth/login').send({ email, password });

  async function cleanup(): Promise<void> {
    const user = await prisma.user.findUnique({ where: { email: EMAIL } });
    if (!user) return;
    const balances = await prisma.leaveBalance.findMany({ where: { userId: user.id } });
    await prisma.balanceAdjustment.deleteMany({
      where: { balanceId: { in: balances.map((b) => b.id) } },
    });
    await prisma.leaveBalance.deleteMany({ where: { userId: user.id } });
    await prisma.auditLog.deleteMany({
      where: { OR: [{ entityId: user.id }, { actorId: user.id }] },
    });
    await prisma.auditLog.deleteMany({
      where: { entityType: 'LeaveBalance', entityId: { in: balances.map((b) => String(b.id)) } },
    });
    await prisma.user.delete({ where: { id: user.id } });
  }

  let restoreSettings: () => Promise<void> = async () => undefined;
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, { swagger: false });
    await app.init();
    restoreSettings = await useDefaultSettings(app);
    prisma = app.get(PrismaService);
    auth = app.get(AuthService);
    await cleanup();
    admin = (await login('admin@acme.test', 'Admin@123').expect(200)).get('Set-Cookie') ?? [];
    hr = (await login('hr@acme.test', 'Hr@12345').expect(200)).get('Set-Cookie') ?? [];
    employee = (await login('rohan@acme.test', 'Employee@123').expect(200)).get('Set-Cookie') ?? [];
  });

  afterAll(async () => {
    await cleanup();
    await restoreSettings();
    await app.close();
  });

  it("creates a user with this year's balances, and validates input", async () => {
    const employeeRole = await prisma.role.findUniqueOrThrow({ where: { name: 'EMPLOYEE' } });
    const body = {
      empCode: 'E2E-900',
      name: 'New Hire',
      email: EMAIL.toUpperCase(),
      department: 'Engineering',
      designation: 'Intern',
      joiningDate: '2026-12-01',
      dob: '',
      roleId: employeeRole.id,
      password: 'Welcome@123',
    };
    await http()
      .post('/api/users')
      .set('Cookie', admin)
      .send({ ...body, password: 'short' })
      .expect(400);
    const res = await http().post('/api/users').set('Cookie', admin).send(body).expect(201);
    createdId = res.body.id;
    expect(res.body).toMatchObject({
      email: EMAIL,
      dob: null,
      role: { name: 'EMPLOYEE' },
      isActive: true,
    });
    expect(res.body).not.toHaveProperty('passwordHash');

    // balances only for leave types that have one (Sick, Casual), not Unpaid
    const types = await prisma.leaveType.count({ where: { isActive: true, hasBalance: true } });
    expect(await prisma.leaveBalance.count({ where: { userId: createdId } })).toBe(types);
    expect(res.body).toMatchObject({ isTracked: true, linkedAccount: null, linkedFrom: null });

    await http().post('/api/users').set('Cookie', admin).send(body).expect(409);
    await http().post('/api/users').set('Cookie', hr).send(body).expect(403);
  });

  it('keeps users and balances Admin-only (HR has neither)', async () => {
    const list = await http().get('/api/users?q=new%20hire').set('Cookie', admin).expect(200);
    expect(list.body.map((u: { id: string }) => u.id)).toContain(createdId);
    await http().get('/api/users').set('Cookie', hr).expect(403);
    await http().get('/api/users').set('Cookie', employee).expect(403);
    await http().patch(`/api/users/${createdId}`).set('Cookie', hr).send({ name: 'X' }).expect(403);
    await http().get(`/api/users/${createdId}/balances`).set('Cookie', hr).expect(403);
    await http().get(`/api/users/${createdId}/balances`).set('Cookie', admin).expect(200);
  });

  it('shows the seeded two-account HR person and gives staff accounts no balances', async () => {
    const list = await http().get('/api/users?q=priya').set('Cookie', admin).expect(200);
    const staff = list.body.find((u: { email: string }) => u.email === 'hr@acme.test');
    const own = list.body.find((u: { email: string }) => u.email === 'priya@acme.test');
    expect(staff).toMatchObject({
      isTracked: false,
      linkedAccount: { email: 'priya@acme.test' },
      linkedFrom: null,
    });
    expect(own).toMatchObject({
      isTracked: true,
      linkedAccount: null,
      linkedFrom: { email: 'hr@acme.test' },
    });
    const balances = await http()
      .get(`/api/users/${staff.id}/balances`)
      .set('Cookie', admin)
      .expect(200);
    expect(balances.body.balances).toEqual([]);
  });

  it('links a staff account to an employee account, with every invariant enforced', async () => {
    const staff = await prisma.user.findUniqueOrThrow({ where: { email: 'hr@acme.test' } });
    const priya = await prisma.user.findUniqueOrThrow({ where: { email: 'priya@acme.test' } });
    const adminUser = await prisma.user.findUniqueOrThrow({ where: { email: 'admin@acme.test' } });
    const link = (id: string, linkedUserId: string | null, cookie = admin) =>
      http().patch(`/api/users/${id}/linked-account`).set('Cookie', cookie).send({ linkedUserId });

    await link(adminUser.id, createdId, hr).expect(403); // users.manage only
    await http()
      .patch(`/api/users/${adminUser.id}/linked-account`)
      .set('Cookie', admin)
      .send({})
      .expect(400);
    await link(adminUser.id, adminUser.id).expect(400); // not to itself
    await link(createdId, priya.id).expect(400); // an employee account cannot link
    await link(adminUser.id, staff.id).expect(400); // target must be an employee account
    await link(adminUser.id, priya.id).expect(409); // already linked from hr@

    const res = await link(adminUser.id, createdId).expect(200);
    expect(res.body.linkedAccount).toMatchObject({ id: createdId, email: EMAIL });
    expect(
      await prisma.auditLog.count({ where: { action: 'user.linked', entityId: adminUser.id } }),
    ).toBe(1);

    // a linked employee account must keep a role that applies for leave
    const hrRole = await prisma.role.findUniqueOrThrow({ where: { name: 'HR' } });
    await http()
      .patch(`/api/users/${createdId}/role`)
      .set('Cookie', admin)
      .send({ roleId: hrRole.id })
      .expect(409);

    const unlinked = await link(adminUser.id, null).expect(200);
    expect(unlinked.body.linkedAccount).toBeNull();
    await prisma.auditLog.deleteMany({
      where: { action: { in: ['user.linked', 'user.unlinked'] }, entityId: adminUser.id },
    });
  });

  it('edits details', async () => {
    const res = await http()
      .patch(`/api/users/${createdId}`)
      .set('Cookie', admin)
      .send({ designation: 'Software Engineer', mobile: '' })
      .expect(200);
    expect(res.body).toMatchObject({ designation: 'Software Engineer', mobile: null });
    await http()
      .patch(`/api/users/${createdId}`)
      .set('Cookie', admin)
      .send({ email: 'admin@acme.test' })
      .expect(409);
  });

  it('deactivates (no login, hidden from presence) and reactivates', async () => {
    await expect(auth.login(EMAIL, 'Welcome@123')).resolves.toBeDefined();
    await http()
      .patch(`/api/users/${createdId}/status`)
      .set('Cookie', admin)
      .send({ isActive: false })
      .expect(200);
    const res = await login(EMAIL, 'Welcome@123').expect(401);
    expect(res.body.message).toMatch(/deactivated/);
    const presence = await http().get('/api/dashboard/presence').set('Cookie', admin).expect(200);
    const everyone = [...presence.body.inOffice, ...presence.body.wfh, ...presence.body.onLeave];
    expect(everyone.some((p: { id: string }) => p.id === createdId)).toBe(false);
    await http()
      .patch(`/api/users/${createdId}/status`)
      .set('Cookie', admin)
      .send({ isActive: true })
      .expect(200);
    await expect(auth.login(EMAIL, 'Welcome@123')).resolves.toBeDefined();
  });

  it('resets the password', async () => {
    await http()
      .post(`/api/users/${createdId}/reset-password`)
      .set('Cookie', admin)
      .send({ password: 'Fresh@2026' })
      .expect(204);
    await expect(auth.login(EMAIL, 'Welcome@123')).rejects.toThrow('Invalid email or password');
    await expect(auth.login(EMAIL, 'Fresh@2026')).resolves.toBeDefined();
    const log = await prisma.auditLog.findFirst({
      where: { action: 'user.password_reset', entityId: createdId },
    });
    expect(JSON.stringify(log?.metadata ?? {})).not.toContain('Fresh@2026');
  });

  it('assigns roles; an Admin cannot remove their own Admin role or the last Admin', async () => {
    const hrRole = await prisma.role.findUniqueOrThrow({ where: { name: 'HR' } });
    const employeeRole = await prisma.role.findUniqueOrThrow({ where: { name: 'EMPLOYEE' } });
    const res = await http()
      .patch(`/api/users/${createdId}/role`)
      .set('Cookie', admin)
      .send({ roleId: hrRole.id })
      .expect(200);
    expect(res.body).toMatchObject({ role: { name: 'HR' }, isTracked: false });
    // back to EMPLOYEE: this year's balances are created again (idempotent)
    await prisma.leaveBalance.deleteMany({ where: { userId: createdId } });
    const back = await http()
      .patch(`/api/users/${createdId}/role`)
      .set('Cookie', admin)
      .send({ roleId: employeeRole.id })
      .expect(200);
    expect(back.body.isTracked).toBe(true);
    const types = await prisma.leaveType.count({ where: { isActive: true, hasBalance: true } });
    expect(await prisma.leaveBalance.count({ where: { userId: createdId } })).toBe(types);

    const me = await prisma.user.findUniqueOrThrow({ where: { email: 'admin@acme.test' } });
    const own = await http()
      .patch(`/api/users/${me.id}/role`)
      .set('Cookie', admin)
      .send({ roleId: hrRole.id })
      .expect(403);
    expect(own.body.message).toBe('You cannot remove your own Admin role');
    await http()
      .patch(`/api/users/${me.id}/status`)
      .set('Cookie', admin)
      .send({ isActive: false })
      .expect(403);
    await http()
      .patch(`/api/users/${createdId}/role`)
      .set('Cookie', hr)
      .send({ roleId: hrRole.id })
      .expect(403);
  });

  it('adjusts balances with a reason and keeps the history', async () => {
    const { body } = await http()
      .get(`/api/users/${createdId}/balances`)
      .set('Cookie', admin)
      .expect(200);
    const first = body.balances[0] as { id: number; allocated: number; remaining: number };

    await http()
      .post(`/api/balances/${first.id}/adjust`)
      .set('Cookie', admin)
      .send({ delta: 2 })
      .expect(400);
    await http()
      .post(`/api/balances/${first.id}/adjust`)
      .set('Cookie', admin)
      .send({ delta: 0.3, reason: 'odd' })
      .expect(400);
    await http()
      .post(`/api/balances/${first.id}/adjust`)
      .set('Cookie', employee)
      .send({ delta: 2, reason: 'nope' })
      .expect(403);
    // HR lost balances.manage: adjustments are Admin-only
    await http()
      .post(`/api/balances/${first.id}/adjust`)
      .set('Cookie', hr)
      .send({ delta: 2, reason: 'nope' })
      .expect(403);

    const res = await http()
      .post(`/api/balances/${first.id}/adjust`)
      .set('Cookie', admin)
      .send({ delta: 1.5, reason: 'Worked on a holiday' })
      .expect(201);
    expect(res.body.allocated).toBe(first.allocated + 1.5);

    await http()
      .post(`/api/balances/${first.id}/adjust`)
      .set('Cookie', admin)
      .send({ delta: -500, reason: 'too much' })
      .expect(400);

    const after = await http()
      .get(`/api/users/${createdId}/balances`)
      .set('Cookie', admin)
      .expect(200);
    const row = after.body.balances.find((b: { id: number }) => b.id === first.id);
    expect(row.remaining).toBe(first.remaining + 1.5);
    expect(row.adjustments[0]).toMatchObject({
      delta: 1.5,
      reason: 'Worked on a holiday',
      changedBy: 'Aarav Mehta',
    });
  });
});
