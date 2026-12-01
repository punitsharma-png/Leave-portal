import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import { hashPassword, verifyPassword } from '../common/password';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { passwordProblems } from './password-policy';
import { RateGate } from './rate-gate.service';

/** Always the answer to "forgot password", whether or not the address belongs to an account. */
export const FORGOT_PASSWORD_MESSAGE =
  'If an account exists for this email, a reset link has been sent.';
export const INVALID_LINK_MESSAGE = 'This link is invalid or has expired. Request a new one.';

/** At most this many reset requests per email per window, and per IP per window. */
export const EMAIL_LIMIT = { limit: 3, windowSeconds: 15 * 60 } as const;
export const IP_LIMIT = { limit: 10, windowSeconds: 60 * 60 } as const;
/** A signed-in user must wait this long between "send me a link" requests. */
export const CHANGE_COOLDOWN_MINUTES = 15;

type Source = 'forgot' | 'self' | 'admin';

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

/** The only place a reset token is made, stored (as a hash) and redeemed. */
@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
    private readonly gate: RateGate,
  ) {}

  // ---------------------------------------------------------------- requesting a link

  /**
   * Public "forgot password". Never reveals whether the email exists: the caller always answers
   * with FORGOT_PASSWORD_MESSAGE, and over a limit nothing happens (also silently). Only an
   * active account gets a link, sent to its own address.
   */
  async forgot(email: string, ip: string | null): Promise<void> {
    const address = email.trim().toLowerCase();
    // Both counters are always evaluated, so unknown addresses are limited exactly like known ones.
    const emailOk = await this.gate.allow(
      `pwreset:email:${sha256(address).slice(0, 32)}`,
      EMAIL_LIMIT.limit,
      EMAIL_LIMIT.windowSeconds,
    );
    const ipOk = await this.gate.allow(
      `pwreset:ip:${ip ?? 'unknown'}`,
      IP_LIMIT.limit,
      IP_LIMIT.windowSeconds,
    );
    if (!emailOk || !ipOk) {
      this.logger.warn('Password reset request limited');
      return;
    }
    const user = await this.prisma.user.findUnique({
      where: { email: address },
      select: { id: true, name: true, email: true, isActive: true },
    });
    if (!user?.isActive) return;
    await this.issue(user, ip, 'forgot', user.id);
  }

  /** A signed-in user asks for a link to their OWN address (never one they typed). */
  async requestForSelf(userId: string, ip: string | null): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, name: true, email: true, isActive: true },
    });
    const since = new Date(Date.now() - CHANGE_COOLDOWN_MINUTES * 60_000);
    const last = await this.prisma.passwordResetToken.findFirst({
      where: { userId, createdAt: { gte: since } },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    if (last) {
      const wait = Math.max(
        1,
        Math.ceil(
          (last.createdAt.getTime() + CHANGE_COOLDOWN_MINUTES * 60_000 - Date.now()) / 60_000,
        ),
      );
      throw new HttpException(
        `A link was already sent. You can request another in ${wait} minute${wait === 1 ? '' : 's'}.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    await this.issue(user, ip, 'self', user.id);
  }

  /** Admin: send the same link to an employee, without knowing or typing any password. */
  async sendToUser(targetId: string, actorId: string, ip: string | null): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: targetId },
      select: { id: true, name: true, email: true, isActive: true },
    });
    if (!user) throw new NotFoundException('User not found');
    if (!user.isActive)
      throw new BadRequestException('Activate this account before sending a link');
    await this.issue(user, ip, 'admin', actorId);
  }

  private async issue(
    user: { id: string; name: string; email: string },
    ip: string | null,
    source: Source,
    actorId: string,
  ): Promise<void> {
    const raw = randomBytes(32).toString('base64url');
    const minutes = this.settings.get('passwordResetTokenMinutes');
    const expiresAt = new Date(Date.now() + minutes * 60_000);
    await this.prisma.$transaction(async (tx) => {
      // A new link replaces every earlier unused one.
      await tx.passwordResetToken.updateMany({
        where: { userId: user.id, usedAt: null, expiresAt: { gt: new Date() } },
        data: { expiresAt: new Date() },
      });
      await tx.passwordResetToken.create({
        data: { userId: user.id, tokenHash: sha256(raw), expiresAt, requestedIp: ip },
      });
      await this.audit.log(
        {
          actorId,
          action: source === 'admin' ? 'password.reset_link_sent' : 'password.reset_requested',
          entityType: 'User',
          entityId: user.id,
          // Never the token.
          metadata: { ip, source },
        },
        tx,
      );
    });
    await this.mail.enqueue({
      template: 'password-reset',
      data: {
        name: user.name,
        resetUrl: `${this.mail.context().appBaseUrl}/reset-password?token=${raw}`,
        minutes,
        expiresAt: expiresAt.toISOString(),
      },
      to: [user.email],
    });
  }

  // ---------------------------------------------------------------- redeeming a link

  /** Whether a link can still be used. Says nothing about whose it is. */
  async isValid(token: string): Promise<boolean> {
    return (await this.findUsable(token)) !== null;
  }

  private findUsable(token: string) {
    return this.prisma.passwordResetToken.findFirst({
      where: {
        tokenHash: sha256(token),
        usedAt: null,
        expiresAt: { gt: new Date() },
        user: { isActive: true },
      },
      include: { user: { select: { id: true, name: true, email: true, passwordHash: true } } },
    });
  }

  /**
   * Sets the new password. The link is spent only if everything checks out (a weak password does
   * not burn it), and spending is atomic, so the same link can never work twice, even in a race.
   */
  async reset(token: string, newPassword: string, ip: string | null): Promise<void> {
    const found = await this.findUsable(token);
    if (!found) {
      this.logger.warn(`Password reset with an invalid or expired link from ${ip ?? 'unknown IP'}`);
      throw new BadRequestException(INVALID_LINK_MESSAGE);
    }
    const { user } = found;
    const problems = passwordProblems(newPassword, {
      email: user.email,
      minLength: this.settings.get('passwordMinLength'),
    });
    if (await verifyPassword(newPassword, user.passwordHash)) {
      problems.push('Choose a password you are not using now');
    }
    if (problems.length > 0) {
      throw new BadRequestException({ message: problems[0], details: problems });
    }

    const passwordHash = await hashPassword(newPassword);
    const changedAt = new Date();
    await this.prisma.$transaction(async (tx) => {
      const spent = await tx.passwordResetToken.updateMany({
        where: { id: found.id, usedAt: null, expiresAt: { gt: new Date() } },
        data: { usedAt: changedAt },
      });
      if (spent.count !== 1) throw new BadRequestException(INVALID_LINK_MESSAGE);
      await tx.user.update({
        where: { id: user.id },
        data: {
          passwordHash,
          passwordChangedAt: changedAt,
          mustChangePassword: false,
          // Every existing session, on every device, stops working.
          tokenVersion: { increment: 1 },
        },
      });
      await tx.passwordResetToken.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { expiresAt: changedAt },
      });
      await this.audit.log(
        {
          actorId: user.id,
          action: 'password.reset_completed',
          entityType: 'User',
          entityId: user.id,
          metadata: { ip },
        },
        tx,
      );
    });
    await this.mail.enqueue({
      template: 'password-changed',
      data: { name: user.name, changedAt: changedAt.toISOString() },
      to: [user.email],
    });
  }

  /** Signed-in user changes their own password (used from Profile or forced first-login change). */
  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
    ip: string | null,
  ): Promise<{ tokenVersion: number }> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, name: true, email: true, passwordHash: true },
    });
    if (!(await verifyPassword(currentPassword, user.passwordHash))) {
      throw new BadRequestException('Current password is incorrect');
    }
    const problems = passwordProblems(newPassword, {
      email: user.email,
      minLength: this.settings.get('passwordMinLength'),
    });
    if (await verifyPassword(newPassword, user.passwordHash)) {
      problems.push('Choose a password you are not using now');
    }
    if (problems.length > 0) {
      throw new BadRequestException({ message: problems[0], details: problems });
    }

    const passwordHash = await hashPassword(newPassword);
    const changedAt = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.user.update({
        where: { id: user.id },
        data: {
          passwordHash,
          passwordChangedAt: changedAt,
          mustChangePassword: false,
          tokenVersion: { increment: 1 },
        },
        select: { tokenVersion: true },
      });
      await this.audit.log(
        {
          actorId: user.id,
          action: 'password.changed',
          entityType: 'User',
          entityId: user.id,
          metadata: { ip },
        },
        tx,
      );
      return row;
    });
    await this.mail.enqueue({
      template: 'password-changed',
      data: { name: user.name, changedAt: changedAt.toISOString() },
      to: [user.email],
    });
    return { tokenVersion: updated.tokenVersion };
  }
}
