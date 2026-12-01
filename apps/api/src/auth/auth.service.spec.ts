import { UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import type { AppEnv } from '../config/env.validation';
import type { PrismaService } from '../prisma/prisma.service';
import { AuthService } from './auth.service';

const ENV: Pick<
  AppEnv,
  'JWT_ACCESS_SECRET' | 'JWT_REFRESH_SECRET' | 'JWT_ACCESS_TTL' | 'JWT_REFRESH_TTL'
> = {
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'r'.repeat(32),
  JWT_ACCESS_TTL: 900,
  JWT_REFRESH_TTL: 3600,
};

interface FakeUser {
  id: string;
  email: string;
  passwordHash: string;
  isActive: boolean;
  permissions: string[];
}

async function setup(overrides: Partial<FakeUser> = {}) {
  const user: FakeUser = {
    id: 'user-1',
    email: 'rohan@acme.test',
    passwordHash: await bcrypt.hash('Secret@123', 4),
    isActive: true,
    permissions: ['dashboard.view', 'leave.apply', 'not.a.real.permission'],
    ...overrides,
  };
  const prisma = {
    user: {
      findUnique: jest.fn(({ where }: { where: { id?: string; email?: string } }) => {
        const match = where.id === user.id || where.email === user.email;
        if (!match) return Promise.resolve(null);
        return Promise.resolve({
          id: user.id,
          passwordHash: user.passwordHash,
          isActive: user.isActive,
          empCode: 'EMP001',
          name: 'Rohan',
          email: user.email,
          department: 'Engineering',
          designation: null,
          role: { id: 3, name: 'EMPLOYEE', isSystem: true, permissions: user.permissions },
        });
      }),
    },
  };
  const config = { get: (key: keyof typeof ENV) => ENV[key] };
  const jwt = new JwtService({});
  const service = new AuthService(
    prisma as unknown as PrismaService,
    jwt,
    config as unknown as ConfigService<AppEnv, true>,
  );
  return { service, jwt };
}

describe('AuthService', () => {
  it('logs in with the right password and returns only known permissions', async () => {
    const { service } = await setup();
    const { user, tokens } = await service.login(' Rohan@ACME.test ', 'Secret@123');
    expect(user.permissions).toEqual(['dashboard.view', 'leave.apply']);
    expect(user).not.toHaveProperty('passwordHash');
    expect(await service.verifyToken(tokens.accessToken, 'access')).toBe('user-1');
    expect(await service.verifyToken(tokens.refreshToken, 'refresh')).toBe('user-1');
  });

  it('gives the same error for a wrong password and an unknown email', async () => {
    const { service } = await setup();
    await expect(service.login('rohan@acme.test', 'nope')).rejects.toThrow(
      'Invalid email or password',
    );
    await expect(service.login('ghost@acme.test', 'Secret@123')).rejects.toThrow(
      'Invalid email or password',
    );
  });

  it('blocks deactivated users from logging in', async () => {
    const { service } = await setup({ isActive: false });
    await expect(service.login('rohan@acme.test', 'Secret@123')).rejects.toThrow(/deactivated/);
  });

  it('rejects a refresh token used as an access token (and vice versa)', async () => {
    const { service } = await setup();
    const { tokens } = await service.login('rohan@acme.test', 'Secret@123');
    await expect(service.verifyToken(tokens.refreshToken, 'access')).rejects.toThrow(
      UnauthorizedException,
    );
    await expect(service.verifyToken(tokens.accessToken, 'refresh')).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('rejects tampered or expired tokens', async () => {
    const { service, jwt } = await setup();
    const expired = await jwt.signAsync(
      { sub: 'user-1', type: 'access' },
      { secret: ENV.JWT_ACCESS_SECRET, expiresIn: -10 },
    );
    await expect(service.verifyToken(expired, 'access')).rejects.toThrow(UnauthorizedException);
    await expect(service.verifyToken('garbage', 'access')).rejects.toThrow(UnauthorizedException);
  });

  it('refuses refresh for a user deactivated after login', async () => {
    const { service } = await setup();
    const { tokens } = await service.login('rohan@acme.test', 'Secret@123');
    const deactivated = await setup({ isActive: false });
    await expect(deactivated.service.refresh(tokens.refreshToken)).rejects.toThrow(
      UnauthorizedException,
    );
  });
});
