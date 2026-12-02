/**
 * Runs against the real database. Requires `npm run db:seed` first.
 * Leaves the data as it found it (custom roles it creates are deleted, settings are restored).
 */
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PrismaService } from '../src/prisma/prisma.service';
import { useDefaultSettings } from './session';

const LOGINS = {
  ADMIN: { email: 'admin@acme.test', password: 'Admin@123' },
  HR: { email: 'hr@acme.test', password: 'Hr@12345' },
  EMPLOYEE: { email: 'rohan@acme.test', password: 'Employee@123' },
} as const;
type RoleKey = keyof typeof LOGINS;

describe('Auth + RBAC (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const cookies = {} as Record<RoleKey, string[]>;

  let restoreSettings: () => Promise<void> = async () => undefined;
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, { swagger: false });
    await app.init();
    restoreSettings = await useDefaultSettings(app);
    prisma = app.get(PrismaService);

    for (const role of Object.keys(LOGINS) as RoleKey[]) {
      const res = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send(LOGINS[role])
        .expect(200);
      cookies[role] = res.get('Set-Cookie') ?? [];
    }
  });

  afterAll(async () => {
    await prisma.role.deleteMany({ where: { name: { startsWith: 'E2E_' } } });
    await restoreSettings();
    await app.close();
  });

  const as = (role: RoleKey) => ({
    get: (url: string) => request(app.getHttpServer()).get(url).set('Cookie', cookies[role]),
    post: (url: string) => request(app.getHttpServer()).post(url).set('Cookie', cookies[role]),
    patch: (url: string) => request(app.getHttpServer()).patch(url).set('Cookie', cookies[role]),
    delete: (url: string) => request(app.getHttpServer()).delete(url).set('Cookie', cookies[role]),
  });

  describe('login', () => {
    it('sets httpOnly access and refresh cookies', () => {
      const joined = cookies.ADMIN.join(';');
      expect(joined).toMatch(/access_token=.+HttpOnly/i);
      expect(joined).toMatch(/refresh_token=.+Path=\/api\/auth/i);
      // the web middleware's marker: path /, no secret in it
      const marker = cookies.ADMIN.find((c) => c.startsWith('has_session='));
      expect(marker).toMatch(/^has_session=1;.*Path=\/;/i);
      expect(marker).toMatch(/HttpOnly/i);
    });

    it('rejects a wrong password with a consistent error body', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ email: 'admin@acme.test', password: 'wrong' })
        .expect(401);
      expect(res.body).toMatchObject({ statusCode: 401, message: 'Invalid email or password' });
    });

    it('validates the body', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ email: 'not-an-email', password: '' })
        .expect(400);
      expect(res.body.details).toEqual(expect.arrayContaining(['Enter a valid email address']));
    });
  });

  describe('session', () => {
    it('rejects requests without a session', async () => {
      await request(app.getHttpServer()).get('/api/auth/me').expect(401);
    });

    it('returns the user with role and permissions from /me', async () => {
      const res = await as('HR').get('/api/auth/me').expect(200);
      expect(res.body).toMatchObject({ email: 'hr@acme.test', role: { name: 'HR' } });
      expect(res.body.permissions).toEqual(
        expect.arrayContaining([
          'approvals.manage',
          'holidays.manage',
          'dashboard.insights',
          'presence.view_history',
        ]),
      );
      for (const p of ['settings.manage', 'leave.apply']) {
        expect(res.body.permissions).not.toContain(p);
      }
      expect(res.body).not.toHaveProperty('passwordHash');
    });

    it('rotates tokens with the refresh cookie', async () => {
      const res = await as('EMPLOYEE').post('/api/auth/refresh').expect(200);
      expect(res.body.user.email).toBe('rohan@acme.test');
      expect((res.get('Set-Cookie') ?? []).join(';')).toMatch(/access_token=/);
    });

    it('clears cookies on logout', async () => {
      const res = await request(app.getHttpServer()).post('/api/auth/logout').expect(204);
      const cleared = (res.get('Set-Cookie') ?? []).join(';');
      expect(cleared).toMatch(/access_token=;/);
      expect(cleared).toMatch(/has_session=;/);
    });
  });

  describe('permissions are enforced by the API', () => {
    it('lets anyone signed in read settings', async () => {
      const res = await as('EMPLOYEE').get('/api/settings').expect(200);
      expect(res.body.weekendDays).toEqual([0, 6]);
    });

    it.each<[RoleKey, number]>([
      ['EMPLOYEE', 403],
      ['HR', 403],
      ['ADMIN', 200],
    ])('GET /roles as %s -> %i', async (role, status) => {
      await as(role).get('/api/roles').expect(status);
    });

    it.each<RoleKey>(['HR', 'ADMIN'])(
      '%s cannot reach the apply API (staff use their linked employee account)',
      async (role) => {
        const body = { type: 'WFH', startDate: '2030-01-07', endDate: '2030-01-07' };
        await as(role).post('/api/requests').send(body).expect(403);
        await as(role).post('/api/requests/preview').send(body).expect(403);
        await as(role).get('/api/requests/mine').expect(403);
        // "apply on behalf" no longer exists
        await as(role).post('/api/requests/on-behalf').send(body).expect(404);
        await as(role).get('/api/requests/on-behalf/employees').expect(404);
      },
    );

    it('lets employees apply (preview)', async () => {
      await as('EMPLOYEE')
        .post('/api/requests/preview')
        .send({ type: 'WFH', startDate: '2030-01-07', endDate: '2030-01-07' })
        .expect(200);
    });

    it('blocks HR from changing settings', async () => {
      await as('HR').patch('/api/settings/allowPastDates').send({ value: false }).expect(403);
    });
  });

  describe('settings (admin)', () => {
    it('updates a setting, audit-logs it and validates input', async () => {
      const before = await as('ADMIN').get('/api/settings').expect(200);
      const original: unknown = before.body.wfhMonthlyLimit;

      await as('ADMIN').patch('/api/settings/wfhMonthlyLimit').send({ value: 3 }).expect(200);
      expect((await as('EMPLOYEE').get('/api/settings')).body.wfhMonthlyLimit).toBe(3);
      const log = await prisma.auditLog.findFirst({
        where: { action: 'setting.updated', entityId: 'wfhMonthlyLimit' },
        orderBy: { createdAt: 'desc' },
      });
      expect(log?.metadata).toMatchObject({ to: 3 });

      await as('ADMIN').patch('/api/settings/wfhMonthlyLimit').send({ value: 'lots' }).expect(400);
      await as('ADMIN').patch('/api/settings/notARealKey').send({ value: 1 }).expect(404);
      await as('ADMIN')
        .patch('/api/settings/wfhMonthlyLimit')
        .send({ value: original })
        .expect(200);
    });
  });

  describe('roles (admin)', () => {
    it('no longer offers or accepts balances.manage', async () => {
      const list = await as('ADMIN').get('/api/permissions').expect(200);
      expect((list.body as { key: string }[]).map((p) => p.key)).not.toContain('balances.manage');
      await as('ADMIN')
        .post('/api/roles')
        .send({ name: 'E2E_OLD_PERM', permissions: ['dashboard.view', 'balances.manage'] })
        .expect(400);
    });

    it('creates, renames, edits and deletes a custom role', async () => {
      const created = await as('ADMIN')
        .post('/api/roles')
        .send({ name: 'E2E_LEAD', permissions: ['dashboard.view', 'approvals.manage'] })
        .expect(201);
      expect(created.body).toMatchObject({ isSystem: false, userCount: 0 });

      await as('ADMIN').post('/api/roles').send({ name: 'e2e_lead', permissions: [] }).expect(409);
      await as('ADMIN')
        .post('/api/roles')
        .send({ name: 'E2E_BAD', permissions: ['fly'] })
        .expect(400);

      const updated = await as('ADMIN')
        .patch(`/api/roles/${created.body.id}`)
        .send({ name: 'E2E_TEAM_LEAD', permissions: ['dashboard.view'] })
        .expect(200);
      expect(updated.body).toMatchObject({
        name: 'E2E_TEAM_LEAD',
        permissions: ['dashboard.view'],
      });

      await as('ADMIN').delete(`/api/roles/${created.body.id}`).expect(204);
    });

    it('keeps system roles read-only and undeletable', async () => {
      const roles = await as('ADMIN').get('/api/roles').expect(200);
      const hr = (roles.body as { id: number; name: string }[]).find((r) => r.name === 'HR');
      await as('ADMIN').patch(`/api/roles/${hr?.id}`).send({ permissions: [] }).expect(403);
      // and leave.apply can never be granted to the staff system roles
      const refused = await as('ADMIN')
        .patch(`/api/roles/${hr?.id}`)
        .send({ permissions: ['dashboard.view', 'leave.apply'] })
        .expect(400);
      expect(refused.body.message).toMatch(/HR cannot be granted leave.apply/);
      await as('ADMIN').delete(`/api/roles/${hr?.id}`).expect(403);
    });
  });

  // Last, because it exhausts the login rate limit for this app instance.
  it('rate-limits login attempts', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 8; i += 1) {
      const res = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ email: 'nobody@acme.test', password: 'x' });
      statuses.push(res.status);
    }
    expect(statuses).toContain(429);
  });
});
