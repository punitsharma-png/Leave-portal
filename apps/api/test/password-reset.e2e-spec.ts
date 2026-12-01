/**
 * Forgot / change password by emailed link: generic answers, hashed single-use tokens, expiry,
 * throttling, policy, session revocation, the Admin "send link", and that no password or token
 * ever reaches a response, a log line, the audit log or the stored email. Creates and removes its
 * own accounts. Needs Redis (the email queue).
 */
import { Logger, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import { createHash } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { ThrottlerStorage } from '@nestjs/throttler';
import { AuthService } from '../src/auth/auth.service';
import { RateGate } from '../src/auth/rate-gate.service';
import { BCRYPT_ROUNDS } from '../src/common/password';
import { MailService } from '../src/mail/mail.service';
import {
  MAIL_TRANSPORT,
  type MailTransport,
  type OutgoingMail,
  type SendResult,
} from '../src/mail/transports/mail-transport';
import { PrismaService } from '../src/prisma/prisma.service';
import { SettingsService } from '../src/settings/settings.service';
import { sessionCookie, useDefaultSettings } from './session';

jest.setTimeout(60_000);

const EMAIL = 'e2e-reset@acme.test';
const OTHER_EMAIL = 'e2e-reset-other@acme.test';
const PASSWORD = 'Start-pass-9';
const NEW_PASSWORD = 'Brand-new-pass-7';
const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

class CaptureTransport implements MailTransport {
  readonly name = 'console' as const;
  sent: OutgoingMail[] = [];
  send(mail: OutgoingMail): Promise<SendResult> {
    this.sent.push(mail);
    return Promise.resolve({ messageId: `capture-${this.sent.length}` });
  }
}

async function eventually<T>(
  fn: () => Promise<T | null | undefined | false>,
  ms = 15_000,
): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > until) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 100));
  }
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('Password reset (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let gate: RateGate;
  let settings: SettingsService;
  let mail: MailService;
  let admin: string[];
  let adminId = '';
  const transport = new CaptureTransport();
  const userIds: string[] = [];
  const logLines: string[] = [];
  const startedAt = new Date();
  let restoreSettings: () => Promise<void> = async () => undefined;

  const http = () => request(app.getHttpServer());
  const forgot = (email: string) => http().post('/api/auth/forgot-password').send({ email });

  async function makeUser(email: string, active = true): Promise<string> {
    const role = await prisma.role.findUniqueOrThrow({ where: { name: 'EMPLOYEE' } });
    const user = await prisma.user.create({
      data: {
        empCode: `E2E${Math.floor(Math.random() * 1e6)}`,
        name: 'Reset Tester <b>x</b>',
        email,
        passwordHash: await bcrypt.hash(PASSWORD, BCRYPT_ROUNDS),
        roleId: role.id,
        isActive: active,
      },
    });
    userIds.push(user.id);
    return user.id;
  }
  const TEST_EMAILS = [
    EMAIL,
    OTHER_EMAIL,
    'e2e-forced@acme.test',
    'e2e-notforced@acme.test',
    'e2e-policy@acme.test',
  ];
  /** Removes the accounts this suite made, and the audit entries that point at them. */
  async function removeTestUsers(): Promise<void> {
    // A request's trailing background work (an audit row, an email) can land just as we clean up:
    // retry until the account can really be removed.
    for (let attempt = 0; ; attempt++) {
      const ids = (
        await prisma.user.findMany({ where: { email: { in: TEST_EMAILS } }, select: { id: true } })
      ).map((u) => u.id);
      if (ids.length === 0) return;
      try {
        await prisma.auditLog.deleteMany({
          where: { OR: [{ actorId: { in: ids } }, { entityId: { in: ids } }] },
        });
        // Accounts made through the API also got this year's leave balances.
        await prisma.leaveBalance.deleteMany({ where: { userId: { in: ids } } });
        await prisma.user.deleteMany({ where: { id: { in: ids } } });
        return;
      } catch (error) {
        if (attempt >= 8) throw error;
        await pause(250);
      }
    }
  }
  const tokens = (userId: string) =>
    prisma.passwordResetToken.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } });
  const mailsTo = (email: string, subject: RegExp) =>
    transport.sent.filter((m) => m.to.includes(email) && subject.test(m.subject));
  /** The raw token from the newest reset email to this address (as the user would click it). */
  async function emailedToken(email: string, after = 0): Promise<string> {
    const mailTo = await eventually(async () => {
      const list = mailsTo(email, /Reset your/);
      return list.length > after ? list[list.length - 1] : null;
    });
    const match = /reset-password\?token=([A-Za-z0-9_-]+)/.exec(mailTo.text);
    if (!match?.[1]) throw new Error('no link in the email');
    return match[1];
  }
  /** Signs in through the service: the login endpoint itself is rate-limited (5 per minute). */
  const signIn = async (email: string, password: string): Promise<string[]> => {
    const { tokens } = await app.get(AuthService).login(email, password);
    return [`access_token=${tokens.accessToken}`, `refresh_token=${tokens.refreshToken}`];
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MAIL_TRANSPORT)
      .useValue(transport)
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app, { swagger: false });
    await app.init();
    restoreSettings = await useDefaultSettings(app);
    prisma = app.get(PrismaService);
    gate = app.get(RateGate);
    settings = app.get(SettingsService);
    mail = app.get(MailService);
    admin = await sessionCookie(app, 'admin@acme.test', 'Admin@123');
    adminId = (await prisma.user.findUniqueOrThrow({ where: { email: 'admin@acme.test' } })).id;
    await removeTestUsers();
    // Everything the API logs during these tests is captured, to prove no secret is logged.
    for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
        logLines.push(args.map(String).join(' '));
      });
    }
  });

  beforeEach(async () => {
    await gate.clear();
    // The routes' own per-IP limits (login 5/min, reset 10/min) must not carry over between tests.
    const throttler = app.get(ThrottlerStorage) as unknown as {
      _storage: Map<string, unknown>;
      hitExpirations: Map<string, unknown>;
    };
    throttler._storage.clear();
    throttler.hitExpirations.clear();
    transport.sent = [];
    await removeTestUsers();
  });

  afterEach(async () => {
    // Mail and audit work started by a request can still be in flight: let it land first.
    await pause(700);
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await prisma.emailLog.deleteMany({
      where: {
        queuedAt: { gte: startedAt },
        template: { in: ['password-reset', 'password-changed'] },
      },
    });
    await removeTestUsers();
    await prisma.auditLog.deleteMany({
      where: { entityType: 'Setting', createdAt: { gte: startedAt } },
    });
    await gate.clear();
    await restoreSettings();
    await app.close();
  });

  it('answers the same for a known and an unknown email, and only a known one gets a link', async () => {
    const id = await makeUser(EMAIL);
    const known = await forgot(EMAIL).expect(200);
    const unknown = await forgot('nobody-here@acme.test').expect(200);
    expect(known.body).toEqual(unknown.body);
    expect(known.body.message).toBe(
      'If an account exists for this email, a reset link has been sent.',
    );

    await eventually(async () => (await tokens(id)).length === 1);
    await eventually(async () => mailsTo(EMAIL, /Reset your/).length === 1);
    await pause(600); // the unknown address had its chance
    expect(mailsTo('nobody-here@acme.test', /./)).toHaveLength(0);
    expect(
      await prisma.passwordResetToken.count({
        where: { requestedIp: { not: null }, user: { email: 'nobody-here@acme.test' } },
      }),
    ).toBe(0);
    // case and spacing do not matter
    await forgot('  E2E-Reset@ACME.test ').expect(200);
    await eventually(async () => mailsTo(EMAIL, /Reset your/).length === 2); // let it land before the next test
  });

  it('stores only the SHA-256 of the token, expiring after the configured minutes, and wipes the email afterwards', async () => {
    const id = await makeUser(EMAIL);
    await forgot(EMAIL).expect(200);
    const raw = await emailedToken(EMAIL);
    const [row] = await tokens(id);
    expect(row?.tokenHash).toBe(sha256(raw));
    expect(row?.tokenHash).not.toContain(raw);
    const minutes = settings.get('passwordResetTokenMinutes');
    expect(
      Math.abs((row?.expiresAt.getTime() ?? 0) - (Date.now() + minutes * 60_000)),
    ).toBeLessThan(15_000);
    expect(row?.usedAt).toBeNull();

    // The email log keeps the facts, but not the link.
    const log = await eventually(async () => {
      const l = await prisma.emailLog.findFirst({
        where: { template: 'password-reset', toAddresses: { has: EMAIL } },
        orderBy: { queuedAt: 'desc' },
      });
      return l?.status === 'SENT' ? l : null;
    });
    expect(JSON.stringify(log)).not.toContain(raw);
    expect(log.payload).toEqual({ redacted: true });
    expect(log.subject).toBe('Reset your LeaveApp password');
    // The Admin cannot retry an email whose link is no longer stored.
    await http().post(`/api/admin/email/logs/${log.id}/retry`).set('Cookie', admin).expect(400);
  });

  it('validates a link without saying whose it is, and never caches it or leaks it in a Referer', async () => {
    await makeUser(EMAIL);
    await forgot(EMAIL).expect(200);
    const raw = await emailedToken(EMAIL);
    const ok = await http().get(`/api/auth/reset-password/validate?token=${raw}`).expect(200);
    expect(ok.body).toEqual({ valid: true });
    expect(ok.headers['cache-control']).toBe('no-store');
    expect(ok.headers['referrer-policy']).toBe('no-referrer');
    const bad = await http()
      .get(`/api/auth/reset-password/validate?token=${'A'.repeat(43)}`)
      .expect(200);
    expect(bad.body).toEqual({ valid: false });
    await http().get('/api/auth/reset-password/validate?token=short').expect(400);
    await http().get('/api/auth/reset-password/validate').expect(400);
  });

  it('a weak, email-like or unchanged password is refused and does not burn the link; a good one works once', async () => {
    const id = await makeUser(EMAIL);
    await forgot(EMAIL).expect(200);
    const raw = await emailedToken(EMAIL);
    const reset = (newPassword: string) =>
      http().post('/api/auth/reset-password').send({ token: raw, newPassword });

    for (const [weak, hint] of [
      ['short1', /at least 8/],
      ['onlyletters', /number/],
      ['12345678901', /letter/],
      [EMAIL, /email address/],
      [PASSWORD, /not using now/],
    ] as const) {
      const res = await reset(weak).expect(400);
      expect(res.body.message).toMatch(hint);
      expect(JSON.stringify(res.body)).not.toContain(
        weak.length > 6 ? `"${weak}"` : '"never-matches"',
      );
    }
    expect((await tokens(id))[0]?.usedAt).toBeNull(); // still usable

    const oldSession = await signIn(EMAIL, PASSWORD);
    await http().get('/api/auth/me').set('Cookie', oldSession).expect(200);
    const before = await prisma.user.findUniqueOrThrow({ where: { id } });

    const done = await reset(NEW_PASSWORD).expect(200);
    expect(JSON.stringify(done.body)).not.toContain(NEW_PASSWORD);
    expect(done.headers['cache-control']).toBe('no-store');

    // New password works, old one does not, and every older session is signed out.
    await http().post('/api/auth/login').send({ email: EMAIL, password: PASSWORD }).expect(401);
    await http()
      .get('/api/auth/me')
      .set('Cookie', await signIn(EMAIL, NEW_PASSWORD))
      .expect(200);
    await http().get('/api/auth/me').set('Cookie', oldSession).expect(401);
    const after = await prisma.user.findUniqueOrThrow({ where: { id } });
    expect(after.tokenVersion).toBeGreaterThan(before.tokenVersion);
    expect(after.passwordChangedAt).not.toBeNull();
    expect(after.mustChangePassword).toBe(false);
    expect(bcrypt.getRounds(after.passwordHash)).toBe(BCRYPT_ROUNDS);

    // Single use.
    await reset('Another-pass-3').expect(400);
    await http()
      .get(`/api/auth/reset-password/validate?token=${raw}`)
      .expect(200)
      .expect({ valid: false });

    // A confirmation goes to the same address.
    await eventually(async () => mailsTo(EMAIL, /password was changed/).length === 1);
  });

  it('two people racing the same link: exactly one wins', async () => {
    await makeUser(EMAIL);
    await forgot(EMAIL).expect(200);
    const raw = await emailedToken(EMAIL);
    const results = await Promise.all(
      ['Racer-one-pass1', 'Racer-two-pass2'].map((newPassword) =>
        http().post('/api/auth/reset-password').send({ token: raw, newPassword }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
  });

  it('a new link invalidates every earlier unused one', async () => {
    const id = await makeUser(EMAIL);
    await forgot(EMAIL).expect(200);
    const first = await emailedToken(EMAIL);
    await forgot(EMAIL).expect(200);
    const second = await emailedToken(EMAIL, 1);
    expect(second).not.toBe(first);
    await http()
      .get(`/api/auth/reset-password/validate?token=${first}`)
      .expect(200)
      .expect({ valid: false });
    await http()
      .get(`/api/auth/reset-password/validate?token=${second}`)
      .expect(200)
      .expect({ valid: true });
    expect(await tokens(id)).toHaveLength(2);
  });

  it('an expired link is refused', async () => {
    const id = await makeUser(EMAIL);
    await forgot(EMAIL).expect(200);
    const raw = await emailedToken(EMAIL);
    await prisma.passwordResetToken.updateMany({
      where: { userId: id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await http()
      .get(`/api/auth/reset-password/validate?token=${raw}`)
      .expect(200)
      .expect({ valid: false });
    const res = await http()
      .post('/api/auth/reset-password')
      .send({ token: raw, newPassword: NEW_PASSWORD })
      .expect(400);
    expect(res.body.message).toMatch(/invalid or has expired/);
  });

  describe('throttling (silent: the answer never changes)', () => {
    it('allows 3 requests per email per 15 minutes; the 4th gets the same answer and no new link', async () => {
      const id = await makeUser(EMAIL);
      const answers = [];
      for (let i = 0; i < 4; i++) answers.push((await forgot(EMAIL).expect(200)).body);
      expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
      await eventually(async () => (await tokens(id)).length >= 3);
      await pause(800);
      expect(await tokens(id)).toHaveLength(3);
      expect(mailsTo(EMAIL, /Reset your/)).toHaveLength(3);
    });

    it('allows 10 requests per IP per hour, whatever the addresses', async () => {
      const id = await makeUser(EMAIL);
      for (let i = 0; i < 10; i++) await forgot(`nobody-${i}@acme.test`).expect(200);
      await forgot(EMAIL).expect(200); // the 11th from this IP
      await pause(1200);
      expect(await tokens(id)).toHaveLength(0);
      await gate.clear();
      await forgot(EMAIL).expect(200);
      await eventually(async () => (await tokens(id)).length === 1);
    });
  });

  it('gives a deactivated account no link', async () => {
    const id = await makeUser(EMAIL, false);
    await forgot(EMAIL).expect(200);
    await pause(1000);
    expect(await tokens(id)).toHaveLength(0);
    expect(mailsTo(EMAIL, /./)).toHaveLength(0);
  });

  describe('signed-in change flow', () => {
    it('emails ONLY the user’s own address, never one from the request, and applies a cooldown', async () => {
      const id = await makeUser(EMAIL);
      const other = await makeUser(OTHER_EMAIL);
      const cookie = await signIn(EMAIL, PASSWORD);
      const res = await http()
        .post('/api/auth/request-password-change')
        .set('Cookie', cookie)
        .send({})
        .expect(200);
      expect(res.body.message).toBe('A reset link was sent to your email address.');
      await eventually(async () => mailsTo(EMAIL, /Reset your/).length === 1);
      expect(mailsTo(OTHER_EMAIL, /./)).toHaveLength(0);
      expect(await tokens(other)).toHaveLength(0);

      // An address in the body is refused, not used.
      await http()
        .post('/api/auth/request-password-change')
        .set('Cookie', cookie)
        .send({ email: OTHER_EMAIL })
        .expect(400);
      // The cooldown tells the owner when to try again.
      const again = await http()
        .post('/api/auth/request-password-change')
        .set('Cookie', cookie)
        .send({})
        .expect(429);
      expect(again.body.message).toMatch(/request another in \d+ minute/);
      expect(await tokens(id)).toHaveLength(1);

      await http().post('/api/auth/request-password-change').expect(401);
      // the link works like any other
      const raw = await emailedToken(EMAIL);
      await http()
        .post('/api/auth/reset-password')
        .send({ token: raw, newPassword: NEW_PASSWORD })
        .expect(200);
    });
  });

  describe('Admin "send reset link"', () => {
    it('emails the employee without any password, is audited, and is Admin-only', async () => {
      const id = await makeUser(EMAIL);
      const employee = await signIn(EMAIL, PASSWORD);
      await http().post(`/api/users/${id}/send-reset-link`).set('Cookie', employee).expect(403);
      await http().post(`/api/users/${id}/send-reset-link`).set('Cookie', admin).expect(204);
      const raw = await emailedToken(EMAIL);
      expect((await tokens(id))[0]?.tokenHash).toBe(sha256(raw));
      const entry = await prisma.auditLog.findFirst({
        where: { entityId: id, action: 'password.reset_link_sent' },
      });
      expect(entry?.actorId).toBe(adminId);
      expect(JSON.stringify(entry)).not.toContain(raw);
      await http()
        .post(`/api/users/${'00000000-0000-4000-8000-000000000000'}/send-reset-link`)
        .set('Cookie', admin)
        .expect(404);
    });

    it('refuses a deactivated account', async () => {
      const id = await makeUser(EMAIL, false);
      await http().post(`/api/users/${id}/send-reset-link`).set('Cookie', admin).expect(400);
      expect(await tokens(id)).toHaveLength(0);
    });
  });

  describe('settings drive the rules', () => {
    it('passwordMinLength applies to the reset link, Admin create and Admin reset', async () => {
      await settings.update('passwordMinLength', 12, adminId);
      const id = await makeUser(EMAIL);
      await forgot(EMAIL).expect(200);
      const raw = await emailedToken(EMAIL);
      const tooShort = await http()
        .post('/api/auth/reset-password')
        .send({ token: raw, newPassword: 'Eleven-pa-1' })
        .expect(400);
      expect(tooShort.body.message).toBe('Use at least 12 characters');
      await http()
        .post('/api/auth/reset-password')
        .send({ token: raw, newPassword: 'Twelve-chars-1' })
        .expect(200);

      await http()
        .post(`/api/users/${id}/reset-password`)
        .set('Cookie', admin)
        .send({ password: 'Eleven-pa-1' })
        .expect(400);
      const role = await prisma.role.findUniqueOrThrow({ where: { name: 'EMPLOYEE' } });
      await http()
        .post('/api/users')
        .set('Cookie', admin)
        .send({
          empCode: 'E2EPOL1',
          name: 'Policy Test',
          email: 'e2e-policy@acme.test',
          roleId: role.id,
          password: 'Eleven-pa-1',
        })
        .expect(400);
      expect(await prisma.user.count({ where: { email: 'e2e-policy@acme.test' } })).toBe(0);
    });

    it('passwordResetTokenMinutes sets how long a link lives', async () => {
      await settings.update('passwordResetTokenMinutes', 5, adminId);
      const id = await makeUser(EMAIL);
      await forgot(EMAIL).expect(200);
      await emailedToken(EMAIL);
      const [row] = await tokens(id);
      expect(Math.abs((row?.expiresAt.getTime() ?? 0) - (Date.now() + 5 * 60_000))).toBeLessThan(
        15_000,
      );
    });

    it('forcePasswordChangeOnFirstLogin marks a new account, and a reset clears it', async () => {
      await settings.update('forcePasswordChangeOnFirstLogin', true, adminId);
      const role = await prisma.role.findUniqueOrThrow({ where: { name: 'EMPLOYEE' } });
      const created = await http()
        .post('/api/users')
        .set('Cookie', admin)
        .send({
          empCode: 'E2EFRC1',
          name: 'Forced Change',
          email: 'e2e-forced@acme.test',
          roleId: role.id,
          password: PASSWORD,
        })
        .expect(201);
      userIds.push(created.body.id as string);
      const me = await http()
        .get('/api/auth/me')
        .set('Cookie', await signIn('e2e-forced@acme.test', PASSWORD))
        .expect(200);
      expect(me.body.mustChangePassword).toBe(true);

      await forgot('e2e-forced@acme.test').expect(200);
      const raw = await emailedToken('e2e-forced@acme.test');
      await http()
        .post('/api/auth/reset-password')
        .send({ token: raw, newPassword: NEW_PASSWORD })
        .expect(200);
      const after = await http()
        .get('/api/auth/me')
        .set('Cookie', await signIn('e2e-forced@acme.test', NEW_PASSWORD))
        .expect(200);
      expect(after.body.mustChangePassword).toBe(false);

      await settings.update('forcePasswordChangeOnFirstLogin', false, adminId);
      const normal = await http()
        .post('/api/users')
        .set('Cookie', admin)
        .send({
          empCode: 'E2EFRC2',
          name: 'Not Forced',
          email: 'e2e-notforced@acme.test',
          roleId: role.id,
          password: PASSWORD,
        })
        .expect(201);
      userIds.push(normal.body.id as string);
      expect(
        (await prisma.user.findUniqueOrThrow({ where: { id: normal.body.id as string } }))
          .mustChangePassword,
      ).toBe(false);
    });
  });

  it('never sends a link that expired while it waited in the queue, and wipes it', async () => {
    const id = await makeUser(EMAIL);
    const log = await prisma.emailLog.create({
      data: {
        template: 'password-reset',
        toAddresses: [EMAIL],
        bccAddresses: [],
        subject: 'Reset your LeaveApp password',
        payload: {
          data: {
            name: 'x',
            resetUrl: 'https://x.example/reset-password?token=STALE-TOKEN',
            minutes: 30,
            expiresAt: new Date().toISOString(),
          },
          replyTo: null,
          fromName: 'LeaveApp',
        },
        queuedAt: new Date(Date.now() - 31 * 60_000),
      },
    });
    const outcome = await mail.deliver(log.id, false);
    expect(outcome).toMatchObject({ status: 'failed', kind: 'permanent', final: true });
    expect(transport.sent).toHaveLength(0);
    const stored = await prisma.emailLog.findUniqueOrThrow({ where: { id: log.id } });
    expect(stored.status).toBe('FAILED');
    expect(JSON.stringify(stored)).not.toContain('STALE-TOKEN');
    expect(await tokens(id)).toHaveLength(0);
  });

  it('keeps every password and token out of the audit log and every captured log line', async () => {
    const id = await makeUser(EMAIL);
    await forgot(EMAIL).expect(200);
    const raw = await emailedToken(EMAIL);
    await http()
      .post('/api/auth/reset-password')
      .send({ token: raw, newPassword: NEW_PASSWORD })
      .expect(200);
    await http()
      .post('/api/auth/reset-password')
      .send({ token: raw, newPassword: NEW_PASSWORD })
      .expect(400);
    await signIn(EMAIL, NEW_PASSWORD);

    const audit = await prisma.auditLog.findMany({ where: { entityId: id } });
    expect(audit.map((a) => a.action)).toEqual(
      expect.arrayContaining(['password.reset_requested', 'password.reset_completed']),
    );
    const dump = JSON.stringify(audit) + logLines.join('\n');
    for (const secret of [raw, NEW_PASSWORD, PASSWORD, sha256(raw)])
      expect(dump).not.toContain(secret);
    // The invalid-link attempt is logged, without the token.
    expect(logLines.some((l) => /invalid or expired link/.test(l))).toBe(true);
  });
});
