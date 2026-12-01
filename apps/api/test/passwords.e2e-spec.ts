/**
 * Password handling: bcrypt cost 12, older hashes upgraded at login, and no password or hash ever
 * leaves the API (responses, errors) or lands in the audit log. Creates and removes its own user.
 */
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { AuthService } from '../src/auth/auth.service';
import { BCRYPT_ROUNDS } from '../src/common/password';
import { PrismaService } from '../src/prisma/prisma.service';
import { sessionCookie, useDefaultSettings } from './session';

const EMAIL = 'e2e-password@acme.test';
const PASSWORD = 'Start-pass-9';
const NEW_PASSWORD = 'Changed-pass-7';

describe('Passwords (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let auth: AuthService;
  let admin: string[];
  let userId = '';
  let restoreSettings: () => Promise<void> = async () => undefined;
  const startedAt = new Date();

  const http = () => request(app.getHttpServer());
  const hashOf = async () =>
    (await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { passwordHash: true } }))
      .passwordHash;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app, { swagger: false });
    await app.init();
    restoreSettings = await useDefaultSettings(app);
    prisma = app.get(PrismaService);
    auth = app.get(AuthService);
    admin = await sessionCookie(app, 'admin@acme.test', 'Admin@123');
    await prisma.user.deleteMany({ where: { email: EMAIL } });
  });

  afterAll(async () => {
    if (userId) {
      await prisma.auditLog.deleteMany({ where: { entityId: userId } });
      await prisma.leaveBalance.deleteMany({ where: { userId } });
      await prisma.user.deleteMany({ where: { id: userId } });
    }
    await prisma.auditLog.deleteMany({
      where: { createdAt: { gte: startedAt }, entityType: 'Setting' },
    });
    await restoreSettings();
    await app.close();
  });

  it('creates an account whose password is stored only as a cost-12 bcrypt hash', async () => {
    const role = await prisma.role.findUniqueOrThrow({ where: { name: 'EMPLOYEE' } });
    const res = await http()
      .post('/api/users')
      .set('Cookie', admin)
      .send({
        empCode: 'E2EPW1',
        name: 'Pass Word',
        email: EMAIL,
        roleId: role.id,
        password: PASSWORD,
      })
      .expect(201);
    userId = res.body.id as string;

    const text = JSON.stringify(res.body);
    expect(text).not.toContain(PASSWORD);
    expect(text).not.toMatch(/passwordHash|\$2[aby]\$/);

    const hash = await hashOf();
    expect(hash).not.toContain(PASSWORD);
    expect(bcrypt.getRounds(hash)).toBe(BCRYPT_ROUNDS);
    expect(await bcrypt.compare(PASSWORD, hash)).toBe(true);
  });

  it('upgrades an older, cheaper hash to the current cost at the next successful login', async () => {
    const old = await bcrypt.hash(PASSWORD, 10);
    await prisma.user.update({ where: { id: userId }, data: { passwordHash: old } });

    // A wrong password never triggers an upgrade.
    await expect(auth.login(EMAIL, 'Wrong-pass-1')).rejects.toThrow('Invalid email or password');
    expect(await hashOf()).toBe(old);

    await auth.login(EMAIL, PASSWORD);
    const upgraded = await hashOf();
    expect(upgraded).not.toBe(old);
    expect(bcrypt.getRounds(upgraded)).toBe(BCRYPT_ROUNDS);
    expect(await bcrypt.compare(PASSWORD, upgraded)).toBe(true);

    // The next login leaves a current hash alone.
    await auth.login(EMAIL, PASSWORD);
    expect(await hashOf()).toBe(upgraded);
  });

  it('does not overwrite a password that changed while the login was being verified', async () => {
    const stale = await bcrypt.hash(PASSWORD, 10); // the hash the login verified
    const changed = await bcrypt.hash(NEW_PASSWORD, BCRYPT_ROUNDS); // what is stored by now
    await prisma.user.update({ where: { id: userId }, data: { passwordHash: changed } });

    await auth['upgradeHashIfOld'](userId, stale, PASSWORD);
    expect(await hashOf()).toBe(changed);

    await prisma.user.update({
      where: { id: userId },
      data: { passwordHash: await bcrypt.hash(PASSWORD, BCRYPT_ROUNDS) },
    });
  });

  it('never returns a password or hash: login, /auth/me, the users list and a user record', async () => {
    const login = await http()
      .post('/api/auth/login')
      .send({ email: EMAIL, password: PASSWORD })
      .expect(200);
    const cookie = (login.headers['set-cookie'] as unknown as string[]).map(
      (c) => c.split(';')[0] ?? '',
    );
    const bodies = [
      JSON.stringify(login.body),
      JSON.stringify((await http().get('/api/auth/me').set('Cookie', cookie).expect(200)).body),
      JSON.stringify((await http().get('/api/users').set('Cookie', admin).expect(200)).body),
      JSON.stringify(
        (await http().get(`/api/users/${userId}`).set('Cookie', admin).expect(200)).body,
      ),
    ];
    for (const body of bodies) {
      expect(body).not.toContain(PASSWORD);
      expect(body).not.toMatch(/passwordHash|\$2[aby]\$/);
    }
  });

  it('does not echo a rejected password back in the error', async () => {
    const weak = 'abc';
    const res = await http()
      .post(`/api/users/${userId}/reset-password`)
      .set('Cookie', admin)
      .send({ password: weak })
      .expect(400);
    expect(JSON.stringify(res.body)).not.toContain(`"${weak}"`);
    const login = await http()
      .post('/api/auth/login')
      .send({ email: EMAIL, password: 'Not-the-one-1' })
      .expect(401);
    expect(JSON.stringify(login.body)).not.toContain('Not-the-one-1');
  });

  it('admin reset stores a new cost-12 hash, logs who did it, and logs no secret', async () => {
    await http()
      .post(`/api/users/${userId}/reset-password`)
      .set('Cookie', admin)
      .send({ password: NEW_PASSWORD })
      .expect(204);
    expect(bcrypt.getRounds(await hashOf())).toBe(BCRYPT_ROUNDS);
    await expect(auth.login(EMAIL, PASSWORD)).rejects.toThrow('Invalid email or password');
    await expect(auth.login(EMAIL, NEW_PASSWORD)).resolves.toBeDefined();

    const entries = await prisma.auditLog.findMany({ where: { entityId: userId } });
    expect(entries.map((e) => e.action)).toEqual(
      expect.arrayContaining(['user.created', 'user.password_reset']),
    );
    const dump = JSON.stringify(entries);
    for (const secret of [PASSWORD, NEW_PASSWORD, 'passwordHash'])
      expect(dump).not.toContain(secret);
    expect(dump).not.toMatch(/\$2[aby]\$/);
  });

  it('a deactivated account cannot sign in, even with the right password', async () => {
    await prisma.user.update({ where: { id: userId }, data: { isActive: false } });
    await expect(auth.login(EMAIL, NEW_PASSWORD)).rejects.toThrow(/deactivated/);
  });

  describe('session revocation (tokenVersion)', () => {
    const cookieOf = (res: request.Response): string[] =>
      (res.headers['set-cookie'] as unknown as string[]).map((c) => c.split(';')[0] ?? '');
    const signIn = async (password: string) =>
      cookieOf(await http().post('/api/auth/login').send({ email: EMAIL, password }).expect(200));
    const reactivate = () =>
      prisma.user.update({ where: { id: userId }, data: { isActive: true } });

    it('Admin reset signs the user out everywhere, and records when the password changed', async () => {
      await reactivate();
      await prisma.user.update({
        where: { id: userId },
        data: { passwordHash: await bcrypt.hash(NEW_PASSWORD, BCRYPT_ROUNDS) },
      });
      const cookies = await signIn(NEW_PASSWORD);
      await http().get('/api/auth/me').set('Cookie', cookies).expect(200);
      const before = await prisma.user.findUniqueOrThrow({ where: { id: userId } });

      await http()
        .post(`/api/users/${userId}/reset-password`)
        .set('Cookie', admin)
        .send({ password: PASSWORD })
        .expect(204);

      await http().get('/api/auth/me').set('Cookie', cookies).expect(401); // the old access token
      const refreshOnly = cookies.filter((c) => c.startsWith('refresh_token='));
      await http().post('/api/auth/refresh').set('Cookie', refreshOnly).expect(401); // and the refresh token
      const after = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
      expect(after.tokenVersion).toBe(before.tokenVersion + 1);
      expect(after.passwordChangedAt).not.toBeNull();

      // A fresh login works and carries the new version.
      await http()
        .get('/api/auth/me')
        .set('Cookie', await signIn(PASSWORD))
        .expect(200);
    });

    it('refreshing keeps the version, so a normal session continues', async () => {
      const cookies = await signIn(PASSWORD);
      const refreshed = await http()
        .post('/api/auth/refresh')
        .set(
          'Cookie',
          cookies.filter((c) => c.startsWith('refresh_token=')),
        )
        .expect(200);
      await http().get('/api/auth/me').set('Cookie', cookieOf(refreshed)).expect(200);
    });

    it('a token issued before versions existed (no version) still works until the user is revoked', async () => {
      // An account that was never revoked: version 0, like every account before this feature.
      await prisma.user.update({ where: { id: userId }, data: { tokenVersion: 0 } });
      const jwt = app.get(JwtService);
      const secret = app.get(ConfigService).get<string>('JWT_ACCESS_SECRET');
      const legacy = await jwt.signAsync(
        { sub: userId, type: 'access' },
        { secret, expiresIn: '5m', algorithm: 'HS256' },
      );
      const cookie = [`access_token=${legacy}`];
      await http().get('/api/auth/me').set('Cookie', cookie).expect(200);
      await prisma.user.update({ where: { id: userId }, data: { tokenVersion: { increment: 1 } } });
      await http().get('/api/auth/me').set('Cookie', cookie).expect(401);
    });

    it('a token carrying a different version is refused', async () => {
      const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
      const tokens = await auth.issueTokens(userId, user.tokenVersion + 5);
      await http()
        .get('/api/auth/me')
        .set('Cookie', [`access_token=${tokens.accessToken}`])
        .expect(401);
    });
  });
});
