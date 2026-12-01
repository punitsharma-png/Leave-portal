import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { isPermission } from '../common/permissions';
import { toIsoDate } from '../common/dates';
import { hashPassword, needsRehash, verifyPassword } from '../common/password';
import type { AppEnv } from '../config/env.validation';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthUser, JwtPayload, TokenKind } from './auth.types';

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

const INVALID_CREDENTIALS = 'Invalid email or password';
const JWT_ALGORITHM = 'HS256' as const;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService<AppEnv, true>,
  ) {}

  async login(email: string, password: string): Promise<{ user: AuthUser; tokens: TokenPair }> {
    const record = await this.prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() },
      select: { id: true, passwordHash: true, isActive: true, tokenVersion: true },
    });
    const passwordOk = await verifyPassword(password, record?.passwordHash ?? null);
    if (!record || !passwordOk) throw new UnauthorizedException(INVALID_CREDENTIALS);
    if (!record.isActive) {
      throw new UnauthorizedException('Your account is deactivated. Please contact HR.');
    }

    await this.upgradeHashIfOld(record.id, record.passwordHash, password);
    const user = await this.loadActiveUser(record.id);
    return { user, tokens: await this.issueTokens(user.id, record.tokenVersion) };
  }

  /**
   * A hash made with an older, cheaper cost is replaced by one at today's cost, right after a
   * successful login (the only moment the plain password is available). Best effort: a failure
   * never blocks the login, and nothing sensitive is logged.
   */
  private async upgradeHashIfOld(
    userId: string,
    currentHash: string,
    password: string,
  ): Promise<void> {
    if (!needsRehash(currentHash)) return;
    try {
      // Only if the hash is still the one we just verified (a concurrent change wins).
      await this.prisma.user.updateMany({
        where: { id: userId, passwordHash: currentHash },
        data: { passwordHash: await hashPassword(password) },
      });
    } catch (error) {
      this.logger.warn(
        `Could not upgrade the password hash of user ${userId}: ${(error as Error).name}`,
      );
    }
  }

  /** Validates a refresh token and rotates both tokens. */
  async refresh(refreshToken: string): Promise<{ user: AuthUser; tokens: TokenPair }> {
    const payload = await this.verifyPayload(refreshToken, 'refresh');
    const version = payload.tv ?? 0;
    // Refused when the session was revoked (e.g. the password was reset) after this token was made.
    const user = await this.loadActiveUser(payload.sub, version);
    return { user, tokens: await this.issueTokens(user.id, version) };
  }

  async issueTokens(userId: string, tokenVersion: number): Promise<TokenPair> {
    const access: JwtPayload = { sub: userId, type: 'access', tv: tokenVersion };
    const refresh: JwtPayload = { sub: userId, type: 'refresh', tv: tokenVersion };
    const [accessToken, refreshToken] = await Promise.all([
      this.jwt.signAsync(access, {
        secret: this.config.get('JWT_ACCESS_SECRET', { infer: true }),
        expiresIn: this.config.get('JWT_ACCESS_TTL', { infer: true }),
        algorithm: JWT_ALGORITHM,
      }),
      this.jwt.signAsync(refresh, {
        secret: this.config.get('JWT_REFRESH_SECRET', { infer: true }),
        expiresIn: this.config.get('JWT_REFRESH_TTL', { infer: true }),
        algorithm: JWT_ALGORITHM,
      }),
    ]);
    return { accessToken, refreshToken };
  }

  /** Returns the user id, or throws 401 for an invalid / expired / wrong-kind token. */
  async verifyToken(token: string, kind: TokenKind): Promise<string> {
    return (await this.verifyPayload(token, kind)).sub;
  }

  /** Access token -> user id and when the token stops being valid (for long-lived streams). */
  async verifySession(
    token: string,
  ): Promise<{ userId: string; tokenVersion: number; expiresAt: Date | null }> {
    const payload = await this.verifyPayload(token, 'access');
    return {
      userId: payload.sub,
      tokenVersion: payload.tv ?? 0,
      expiresAt: typeof payload.exp === 'number' ? new Date(payload.exp * 1000) : null,
    };
  }

  private async verifyPayload(
    token: string,
    kind: TokenKind,
  ): Promise<JwtPayload & { sub: string }> {
    const secret =
      kind === 'access'
        ? this.config.get('JWT_ACCESS_SECRET', { infer: true })
        : this.config.get('JWT_REFRESH_SECRET', { infer: true });
    let payload: Partial<JwtPayload>;
    try {
      // Pin the algorithm: a token signed any other way (or unsigned) is rejected.
      payload = await this.jwt.verifyAsync<JwtPayload>(token, {
        secret,
        algorithms: [JWT_ALGORITHM],
      });
    } catch {
      throw new UnauthorizedException(
        kind === 'access' ? 'Session expired' : 'Session expired, please log in again',
      );
    }
    if (payload.type !== kind || typeof payload.sub !== 'string') {
      throw new UnauthorizedException('Invalid session');
    }
    return { ...payload, type: kind, sub: payload.sub };
  }

  /** Loads the user with role and permissions; deactivated or missing users get 401. */
  /**
   * Loads the signed-in user. Pass the token's version to also enforce session revocation: a token
   * issued before the last revocation is refused with the same 401 as an expired one.
   */
  async loadActiveUser(userId: string, tokenVersion?: number): Promise<AuthUser> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        empCode: true,
        name: true,
        email: true,
        department: true,
        designation: true,
        isActive: true,
        tokenVersion: true,
        mustChangePassword: true,
        role: { select: { id: true, name: true, isSystem: true, permissions: true } },
      },
    });
    if (!user || !user.isActive) throw new UnauthorizedException('Your account is not active');
    if (tokenVersion !== undefined && tokenVersion !== user.tokenVersion) {
      throw new UnauthorizedException('Session expired, please log in again');
    }

    // Explicit mapping (no spread) so nothing sensitive can ever leak into the response.
    return {
      id: user.id,
      empCode: user.empCode,
      name: user.name,
      email: user.email,
      department: user.department,
      designation: user.designation,
      role: { id: user.role.id, name: user.role.name, isSystem: user.role.isSystem },
      permissions: user.role.permissions.filter(isPermission),
      mustChangePassword: user.mustChangePassword,
    };
  }

  /** Extended profile for the signed-in user's /profile page. */
  async profile(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        id: true,
        empCode: true,
        name: true,
        email: true,
        mobile: true,
        dob: true,
        department: true,
        designation: true,
        joiningDate: true,
        mustChangePassword: true,
        passwordChangedAt: true,
        role: { select: { id: true, name: true, isSystem: true } },
        manager: { select: { id: true, name: true, email: true } },
        linkedUser: { select: { id: true, name: true, email: true, isActive: true } },
        linkedFrom: { select: { id: true, name: true, email: true, isActive: true } },
      },
    });
    return {
      id: user.id,
      empCode: user.empCode,
      name: user.name,
      email: user.email,
      mobile: user.mobile,
      dob: user.dob ? toIsoDate(user.dob) : null,
      department: user.department,
      designation: user.designation,
      joiningDate: user.joiningDate ? toIsoDate(user.joiningDate) : null,
      mustChangePassword: user.mustChangePassword,
      passwordChangedAt: user.passwordChangedAt ? user.passwordChangedAt.toISOString() : null,
      role: user.role,
      manager: user.manager,
      linkedAccount: user.linkedUser,
      linkedFrom: user.linkedFrom,
    };
  }
}
