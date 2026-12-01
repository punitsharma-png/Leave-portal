/**
 * Security review as tests: authorization on every route, token handling, IDOR, SQL injection
 * attempts, mass assignment and holiday-upload abuse. Read-only against the seeded data, except
 * one request it creates and removes.
 */
import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import * as XLSX from 'xlsx';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { AuthService } from '../src/auth/auth.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { sessionCookie, useDefaultSettings } from './session';

type Method = 'get' | 'post' | 'patch' | 'delete';
type Route = [Method, string];

const UUID = '00000000-0000-4000-8000-000000000000';

/** Every route an employee must not reach (staff and admin features). */
const STAFF_ROUTES: Route[] = [
  ['get', '/api/approvals'],
  ['get', '/api/approvals/filters'],
  ['post', `/api/approvals/${UUID}/approve`],
  ['post', `/api/approvals/${UUID}/reject`],
  ['post', `/api/approvals/${UUID}/reverse`],
  ['get', '/api/dashboard/staff/today'],
  ['get', '/api/dashboard/staff/attention'],
  ['get', '/api/dashboard/staff/whos-out'],
  ['get', '/api/dashboard/staff/trend'],
  ['get', '/api/dashboard/staff/activity'],
  ['get', '/api/holidays/template?format=csv&year=2026'],
  ['post', '/api/holidays'],
  ['patch', '/api/holidays/1'],
  ['delete', '/api/holidays/1'],
  ['post', '/api/holidays/upload/preview'],
  ['post', '/api/holidays/upload/confirm'],
];

/** Admin-only routes (HR must not reach them either). */
const ADMIN_ROUTES: Route[] = [
  ['get', '/api/users'],
  ['get', `/api/users/${UUID}`],
  ['post', '/api/users'],
  ['patch', `/api/users/${UUID}`],
  ['patch', `/api/users/${UUID}/status`],
  ['post', `/api/users/${UUID}/reset-password`],
  ['patch', `/api/users/${UUID}/role`],
  ['patch', `/api/users/${UUID}/linked-account`],
  ['get', `/api/users/${UUID}/balances`],
  ['post', '/api/balances/1/adjust'],
  ['get', '/api/roles'],
  ['get', '/api/permissions'],
  ['post', '/api/roles'],
  ['patch', '/api/roles/1'],
  ['delete', '/api/roles/1'],
  ['patch', '/api/settings/allowPastDates'],
  ['post', '/api/settings/reset'],
  ['post', '/api/leave-types'],
  ['patch', '/api/leave-types/1'],
  ['get', '/api/leave-types?includeInactive=true'],
  ['get', '/api/rollover/status'],
  ['post', '/api/rollover/preview'],
  ['post', '/api/rollover/run'],
];

/** Employee-only routes (staff accounts never apply). */
const EMPLOYEE_ROUTES: Route[] = [
  ['post', '/api/requests/preview'],
  ['post', '/api/requests'],
  ['get', '/api/requests/mine'],
  ['patch', `/api/requests/${UUID}`],
  ['post', `/api/requests/${UUID}/cancel`],
];

/** Any signed-in user. */
const SIGNED_IN_ROUTES: Route[] = [
  ['get', '/api/auth/me'],
  ['get', '/api/settings'],
  ['get', '/api/leave-types'],
  ['get', '/api/holidays?year=2026'],
  ['get', '/api/calendar?month=2026-11'],
  ['get', '/api/dashboard/summary'],
  ['get', '/api/dashboard/presence'],
];

describe('Security review (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const c: Record<string, string[]> = {};
  const created: string[] = [];

  const http = () => request(app.getHttpServer());
  const call = (route: Route, cookie?: string[]) => {
    const req = http()[route[0]](route[1]);
    return cookie ? req.set('Cookie', cookie) : req;
  };

  let restoreSettings: () => Promise<void> = async () => undefined;
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, { swagger: false });
    await app.init();
    restoreSettings = await useDefaultSettings(app);
    prisma = app.get(PrismaService);
    c.employee = await sessionCookie(app, 'karan@acme.test', 'Employee@123');
    c.other = await sessionCookie(app, 'meera@acme.test', 'Employee@123');
    c.hr = await sessionCookie(app, 'hr@acme.test', 'Hr@12345');
    c.admin = await sessionCookie(app, 'admin@acme.test', 'Admin@123');
  });

  afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { entityId: { in: created } } });
    await prisma.request.deleteMany({ where: { id: { in: created } } });
    const karan = await prisma.user.findUniqueOrThrow({ where: { email: 'karan@acme.test' } });
    await prisma.leaveBalance.deleteMany({ where: { userId: karan.id, year: 2031 } });
    await restoreSettings();
    await app.close();
  });

  describe('authorization on every route', () => {
    const protectedRoutes = [
      ...STAFF_ROUTES,
      ...ADMIN_ROUTES,
      ...EMPLOYEE_ROUTES,
      ...SIGNED_IN_ROUTES,
    ];

    it.each(protectedRoutes)('%s %s without a session -> 401', async (...route) => {
      await call(route).expect(401);
    });

    it.each([...STAFF_ROUTES, ...ADMIN_ROUTES])('employee %s %s -> 403', async (...route) => {
      await call(route, c.employee).expect(403);
    });

    it.each(ADMIN_ROUTES)('HR %s %s -> 403', async (...route) => {
      await call(route, c.hr).expect(403);
    });

    it.each(EMPLOYEE_ROUTES)('HR and Admin %s %s -> 403 (staff never apply)', async (...route) => {
      await call(route, c.hr).expect(403);
      await call(route, c.admin).expect(403);
    });

    it('the cron endpoint needs its secret', async () => {
      await http().post('/api/cron/rollover').expect(401);
      await http().post('/api/cron/rollover').set('x-cron-secret', 'x'.repeat(48)).expect(401);
      // a session cookie is not a substitute for the secret
      await http().post('/api/cron/rollover').set('Cookie', c.admin).expect(401);
    });
  });

  describe('token handling', () => {
    let userId = '';
    beforeAll(async () => {
      userId = (await prisma.user.findUniqueOrThrow({ where: { email: 'admin@acme.test' } })).id;
    });
    const asToken = (token: string) =>
      http().get('/api/auth/me').set('Authorization', `Bearer ${token}`);

    it('rejects a token signed with another secret', async () => {
      const forged = await app
        .get(JwtService)
        .signAsync(
          { sub: userId, type: 'access' },
          { secret: 'not-the-real-secret-but-long-enough-123456', expiresIn: 900 },
        );
      await asToken(forged).expect(401);
    });

    it('rejects an unsigned ("alg: none") token', async () => {
      const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
      const none = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: userId, type: 'access' })}.`;
      await asToken(none).expect(401);
    });

    it('rejects a refresh token used as an access token, and an expired token', async () => {
      const auth = app.get(AuthService);
      const { refreshToken } = await auth.issueTokens(userId, 0);
      await asToken(refreshToken).expect(401);
      const expired = await app
        .get(JwtService)
        .signAsync(
          { sub: userId, type: 'access', exp: Math.floor(Date.now() / 1000) - 60 },
          { secret: process.env.JWT_ACCESS_SECRET ?? '', algorithm: 'HS256' },
        );
      await asToken(expired).expect(401);
    });

    it('rejects a tampered payload (privilege escalation by editing the token)', async () => {
      const { accessToken } = await app.get(AuthService).issueTokens(userId, 0);
      const [h, , s] = accessToken.split('.');
      const other = (await prisma.user.findUniqueOrThrow({ where: { email: 'karan@acme.test' } }))
        .id;
      const body = Buffer.from(JSON.stringify({ sub: other, type: 'access' })).toString(
        'base64url',
      );
      await asToken(`${h}.${body}.${s}`).expect(401);
    });

    it('a deactivated account is locked out on its next request, even with a valid token', async () => {
      const meera = await prisma.user.findUniqueOrThrow({ where: { email: 'meera@acme.test' } });
      await prisma.user.update({ where: { id: meera.id }, data: { isActive: false } });
      try {
        await http().get('/api/auth/me').set('Cookie', c.other).expect(401);
      } finally {
        await prisma.user.update({ where: { id: meera.id }, data: { isActive: true } });
      }
    });

    it('never returns password hashes', async () => {
      for (const url of ['/api/auth/me', '/api/users']) {
        const res = await http().get(url).set('Cookie', c.admin).expect(200);
        expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|\$2[aby]\$/);
      }
    });
  });

  describe("other people's data (IDOR)", () => {
    let foreignId = '';
    beforeAll(async () => {
      const res = await http()
        .post('/api/requests')
        .set('Cookie', c.other)
        .send({ type: 'WFH', startDate: '2031-03-03', endDate: '2031-03-03' })
        .expect(201);
      foreignId = res.body.request.id;
      created.push(foreignId);
    });

    it("an employee cannot edit, cancel or preview against someone else's request", async () => {
      await http()
        .patch(`/api/requests/${foreignId}`)
        .set('Cookie', c.employee)
        .send({ reason: 'mine now' })
        .expect(403);
      await http()
        .post(`/api/requests/${foreignId}/cancel`)
        .set('Cookie', c.employee)
        .send({})
        .expect(403);
      await http()
        .post('/api/requests/preview')
        .set('Cookie', c.employee)
        .send({ type: 'WFH', startDate: '2031-03-04', endDate: '2031-03-04', requestId: foreignId })
        .expect(404);
      const mine = await http().get('/api/requests/mine').set('Cookie', c.employee).expect(200);
      expect(mine.body.some((r: { id: string }) => r.id === foreignId)).toBe(false);
      expect((await prisma.request.findUniqueOrThrow({ where: { id: foreignId } })).status).toBe(
        'PENDING',
      );
    });

    it('apply-on-behalf is gone: an employee cannot create a request for someone else', async () => {
      const meera = await prisma.user.findUniqueOrThrow({ where: { email: 'meera@acme.test' } });
      await http()
        .post('/api/requests')
        .set('Cookie', c.employee)
        .send({ type: 'WFH', startDate: '2031-03-05', endDate: '2031-03-05', userId: meera.id })
        .expect(400); // unknown field rejected, nothing created
    });
  });

  describe('input handling', () => {
    const INJECTION = [
      "' OR '1'='1",
      '\'; DROP TABLE "User"; --',
      '%',
      '\\',
      '") UNION SELECT * FROM "User" --',
    ];

    it.each(INJECTION)('search parameters treat %j as plain text', async (q) => {
      const users = await http().get('/api/users').query({ q }).set('Cookie', c.admin).expect(200);
      expect(users.body).toEqual([]);
      const approvals = await http()
        .get('/api/approvals')
        .query({ q, department: q })
        .set('Cookie', c.hr)
        .expect(200);
      expect(approvals.body).toEqual([]);
      expect(await prisma.user.count()).toBeGreaterThan(0); // tables are intact
    });

    it('normal searches still match, case-insensitively', async () => {
      const res = await http()
        .get('/api/users')
        .query({ q: 'rOHAN' })
        .set('Cookie', c.admin)
        .expect(200);
      expect(res.body.map((u: { email: string }) => u.email)).toEqual(['rohan@acme.test']);
    });

    it('rejects unknown fields (no mass assignment of protected columns)', async () => {
      await http()
        .post('/api/requests/preview')
        .set('Cookie', c.employee)
        .send({ type: 'WFH', startDate: '2031-03-06', endDate: '2031-03-06', status: 'APPROVED' })
        .expect(400);
      const res = await http()
        .post('/api/requests')
        .set('Cookie', c.employee)
        .send({
          type: 'WFH',
          startDate: '2031-03-06',
          endDate: '2031-03-06',
          exceedsWfhLimit: false,
          overBalance: false,
        })
        .expect(400);
      expect(res.body.message).toMatch(/should not exist/);
      await http()
        .patch('/api/users/00000000-0000-4000-8000-000000000000')
        .set('Cookie', c.admin)
        .send({ passwordHash: 'x', isActive: false })
        .expect(400);
    });

    it('rejects malformed ids and dates with 400, never 500', async () => {
      await http()
        .post('/api/approvals/not-a-uuid/approve')
        .set('Cookie', c.hr)
        .send({})
        .expect(400);
      await http()
        .get('/api/dashboard/presence?date=2026-13-45')
        .set('Cookie', c.employee)
        .expect(400);
      await http().get('/api/calendar?month=../../etc').set('Cookie', c.employee).expect(400);
    });
  });

  describe('holiday upload', () => {
    const upload = (buffer: Buffer, filename: string) =>
      http()
        .post('/api/holidays/upload/preview')
        .set('Cookie', c.hr)
        .field('year', '2026')
        .attach('file', buffer, filename);

    it('accepts only .csv / .xlsx / .xls by name, and checks the content', async () => {
      const res = await upload(Buffer.from('<script>alert(1)</script>'), 'evil.html').expect(400);
      expect(res.body.message).toMatch(/\.csv or \.xlsx/);
      await upload(Buffer.from('MZ\x90\x00 not a spreadsheet'), 'fake.xlsx').expect(400);
    });

    it('refuses files over 1 MB', async () => {
      await upload(Buffer.alloc(1024 * 1024 + 10, 'a'), 'big.csv').expect(413);
    });

    it('refuses more than 400 rows', async () => {
      const csv = [
        'date,name',
        ...Array.from({ length: 450 }, (_, i) => `2026-01-01,Day ${i}`),
      ].join('\n');
      const res = await upload(Buffer.from(csv), 'many.csv').expect(400);
      expect(res.body.message).toMatch(/more than 400 rows/);
    });

    it('refuses an .xlsx that unpacks to a huge size (zip bomb)', async () => {
      const filler = 'x'.repeat(30_000);
      const rows: string[][] = [
        ['date', 'name'],
        ...Array.from({ length: 1000 }, () => ['2026-01-01', filler]),
      ];
      const book = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), 'Holidays');
      const buffer = XLSX.write(book, {
        type: 'buffer',
        bookType: 'xlsx',
        compression: true,
      }) as Buffer;
      expect(buffer.length).toBeLessThan(1024 * 1024); // small on the wire ...
      const res = await upload(buffer, 'bomb.xlsx').expect(400); // ... rejected before unpacking
      expect(res.body.message).toMatch(/too large once unpacked/);
    });

    it('treats formula-like cell text as plain text (stored and shown as text only)', async () => {
      // a quoted CSV field, exactly as Excel writes it
      const csv = 'date,name\n2026-03-10,"=HYPERLINK(""http://evil"",""x"")"\n';
      const res = await upload(Buffer.from(csv), 'formula.csv').expect(200);
      expect(res.body.rows[0]).toMatchObject({ name: '=HYPERLINK("http://evil","x")' });
      expect(await prisma.holiday.count({ where: { name: { startsWith: '=' } } })).toBe(0); // preview saves nothing
    });
  });
});
