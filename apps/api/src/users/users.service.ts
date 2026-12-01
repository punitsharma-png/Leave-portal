import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { AuditService, type Db } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { BalanceLedgerService } from '../balances/balance-ledger.service';
import { parseIsoDate, todayInTimezone, toIsoDate } from '../common/dates';
import { passwordProblems } from '../auth/password-policy';
import { hashPassword } from '../common/password';
import { SYSTEM_ROLES } from '../common/permissions';
import { likeLiteral } from '../common/search';
import { roleIsTracked } from '../common/tracked';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import type { AdjustBalanceDto, CreateUserDto, UpdateUserDto, UsersQueryDto } from './dto/user.dto';

const USER_SELECT = {
  id: true,
  empCode: true,
  name: true,
  email: true,
  mobile: true,
  dob: true,
  department: true,
  designation: true,
  joiningDate: true,
  isActive: true,
  createdAt: true,
  role: { select: { id: true, name: true, isSystem: true, permissions: true } },
  manager: { select: { id: true, name: true, email: true } },
  linkedUser: { select: { id: true, name: true, email: true, isActive: true } },
  linkedFrom: { select: { id: true, name: true, email: true, isActive: true } },
} satisfies Prisma.UserSelect;
type UserRow = Prisma.UserGetPayload<{ select: typeof USER_SELECT }>;

export interface UserView {
  id: string;
  empCode: string;
  name: string;
  email: string;
  mobile: string | null;
  dob: string | null;
  department: string | null;
  designation: string | null;
  joiningDate: string | null;
  isActive: boolean;
  createdAt: string;
  role: { id: number; name: string; isSystem: boolean };
  /** role applies for leave: counted in headcount/presence, holds balances */
  isTracked: boolean;
  manager: { id: string; name: string; email: string } | null;
  /** staff account: the same person's employee account */
  linkedAccount: LinkedAccountView | null;
  /** employee account: the staff account that links to it */
  linkedFrom: LinkedAccountView | null;
}

export interface LinkedAccountView {
  id: string;
  name: string;
  email: string;
  isActive: boolean;
}

export interface BalanceView {
  id: number;
  leaveTypeId: number;
  leaveType: string;
  leaveTypeActive: boolean;
  year: number;
  allocated: number;
  carriedForward: number;
  used: number;
  pending: number;
  remaining: number;
  adjustments: {
    id: string;
    delta: number;
    reason: string;
    createdAt: string;
    changedBy: string;
  }[];
}

const toView = ({ role, manager, linkedUser, linkedFrom, ...u }: UserRow): UserView => ({
  ...u,
  dob: u.dob ? toIsoDate(u.dob) : null,
  joiningDate: u.joiningDate ? toIsoDate(u.joiningDate) : null,
  createdAt: u.createdAt.toISOString(),
  role: { id: role.id, name: role.name, isSystem: role.isSystem },
  isTracked: roleIsTracked(role.permissions),
  manager,
  linkedAccount: linkedUser,
  linkedFrom,
});

const date = (value: string | null | undefined): Date | null | undefined => {
  if (value === undefined) return undefined;
  if (value === null) return null;
  try {
    return parseIsoDate(value);
  } catch {
    throw new BadRequestException(`"${value}" is not a valid date`);
  }
};

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly ledger: BalanceLedgerService,
  ) {}

  async list(query: UsersQueryDto): Promise<UserView[]> {
    const q = query.q?.trim();
    const users = await this.prisma.user.findMany({
      where: {
        ...(query.status === 'active'
          ? { isActive: true }
          : query.status === 'inactive'
            ? { isActive: false }
            : {}),
        ...(q
          ? {
              OR: [
                { name: { contains: likeLiteral(q), mode: 'insensitive' } },
                { empCode: { contains: likeLiteral(q), mode: 'insensitive' } },
                { email: { contains: likeLiteral(q), mode: 'insensitive' } },
                { department: { contains: likeLiteral(q), mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      select: USER_SELECT,
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });
    return users.map(toView);
  }

  async get(id: string): Promise<UserView> {
    const user = await this.prisma.user.findUnique({ where: { id }, select: USER_SELECT });
    if (!user) throw new NotFoundException('User not found');
    return toView(user);
  }

  /** Creates the user and this year's balance for every active leave type. */
  async create(dto: CreateUserDto, actor: AuthUser): Promise<UserView> {
    await this.assertUnique(dto.email, dto.empCode);
    const role = await this.prisma.role.findUnique({ where: { id: dto.roleId } });
    if (!role) throw new BadRequestException('Choose a valid role');
    if (dto.managerId) await this.assertValidManager(dto.managerId);
    this.assertPasswordAllowed(dto.password, dto.email);
    const passwordHash = await hashPassword(dto.password);
    const year = this.currentYear();

    const id = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          empCode: dto.empCode,
          name: dto.name,
          email: dto.email,
          mobile: dto.mobile ?? null,
          dob: date(dto.dob) ?? null,
          department: dto.department ?? null,
          designation: dto.designation ?? null,
          joiningDate: date(dto.joiningDate) ?? null,
          managerId: dto.managerId ?? null,
          passwordHash,
          // Setting forcePasswordChangeOnFirstLogin: the initial password must be replaced at first login.
          mustChangePassword: this.settings.get('forcePasswordChangeOnFirstLogin'),
          roleId: role.id,
        },
      });
      // Only accounts whose role applies for leave get balances (not HR/Admin staff accounts).
      const balancesCreated = await this.ledger.ensureYearForTracked(tx, [user.id], year);
      await this.audit.log(
        {
          actorId: actor.id,
          action: 'user.created',
          entityType: 'User',
          entityId: user.id,
          metadata: {
            empCode: user.empCode,
            email: user.email,
            role: role.name,
            balancesYear: balancesCreated > 0 ? year : null,
          },
        },
        tx,
      );
      return user.id;
    });
    return this.get(id);
  }

  async update(id: string, dto: UpdateUserDto, actor: AuthUser): Promise<UserView> {
    const before = await this.get(id);
    await this.assertUnique(dto.email, dto.empCode, id);
    if (dto.managerId !== undefined && dto.managerId !== null) {
      await this.assertValidManager(dto.managerId, id);
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: {
          ...(dto.empCode !== undefined ? { empCode: dto.empCode } : {}),
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.email !== undefined ? { email: dto.email } : {}),
          ...(dto.mobile !== undefined ? { mobile: dto.mobile } : {}),
          ...(dto.dob !== undefined ? { dob: date(dto.dob) } : {}),
          ...(dto.department !== undefined ? { department: dto.department } : {}),
          ...(dto.designation !== undefined ? { designation: dto.designation } : {}),
          ...(dto.joiningDate !== undefined ? { joiningDate: date(dto.joiningDate) } : {}),
          ...(dto.managerId !== undefined ? { managerId: dto.managerId } : {}),
        },
      });
      const changed = Object.keys(dto).filter(
        (k) => (dto as Record<string, unknown>)[k] !== undefined,
      );
      await this.audit.log(
        {
          actorId: actor.id,
          action: 'user.updated',
          entityType: 'User',
          entityId: id,
          metadata: {
            fields: changed,
            before: {
              ...before,
              role: before.role.name,
              linkedAccount: before.linkedAccount?.id ?? null,
              linkedFrom: before.linkedFrom?.id ?? null,
            },
          },
        },
        tx,
      );
    });
    return this.get(id);
  }

  async setStatus(id: string, isActive: boolean, actor: AuthUser): Promise<UserView> {
    const user = await this.get(id);
    if (id === actor.id && !isActive)
      throw new ForbiddenException('You cannot deactivate your own account');
    if (user.isActive === isActive) return user;
    await this.prisma.$transaction(async (tx) => {
      if (!isActive && user.role.name === SYSTEM_ROLES.ADMIN)
        await this.assertAnotherActiveAdmin(tx, id);
      await tx.user.update({ where: { id }, data: { isActive } });
      await this.audit.log(
        {
          actorId: actor.id,
          action: isActive ? 'user.activated' : 'user.deactivated',
          entityType: 'User',
          entityId: id,
        },
        tx,
      );
    });
    return this.get(id);
  }

  /** The password rules (length from the settings) also apply to what an Admin sets. */
  private assertPasswordAllowed(password: string, email: string): void {
    const problems = passwordProblems(password, {
      email,
      minLength: this.settings.get('passwordMinLength'),
    });
    if (problems.length > 0)
      throw new BadRequestException({ message: problems[0], details: problems });
  }

  async resetPassword(id: string, password: string, actor: AuthUser): Promise<void> {
    const target = await this.get(id);
    this.assertPasswordAllowed(password, target.email);
    const passwordHash = await hashPassword(password);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: {
          passwordHash,
          passwordChangedAt: new Date(),
          // Every session of this user stops working: whoever knew the old password is signed out.
          tokenVersion: { increment: 1 },
        },
      });
      // Never log the password itself.
      await this.audit.log(
        { actorId: actor.id, action: 'user.password_reset', entityType: 'User', entityId: id },
        tx,
      );
    });
  }

  async assignRole(id: string, roleId: number, actor: AuthUser): Promise<UserView> {
    const user = await this.get(id);
    const role = await this.prisma.role.findUnique({ where: { id: roleId } });
    if (!role) throw new BadRequestException('Choose a valid role');
    if (user.role.id === role.id) return user;
    if (id === actor.id && user.role.name === SYSTEM_ROLES.ADMIN) {
      throw new ForbiddenException('You cannot remove your own Admin role');
    }
    const becomesTracked = roleIsTracked(role.permissions);
    if (becomesTracked && user.linkedAccount) {
      throw new ConflictException(
        'This staff account has a linked employee account. Unlink it before giving it a role that applies for leave.',
      );
    }
    if (!becomesTracked && user.linkedFrom) {
      throw new ConflictException(
        `This is ${user.linkedFrom.name}'s linked employee account and must keep a role that applies for leave. Unlink it first.`,
      );
    }
    await this.prisma.$transaction(async (tx) => {
      if (user.role.name === SYSTEM_ROLES.ADMIN && user.isActive)
        await this.assertAnotherActiveAdmin(tx, id);
      await tx.user.update({ where: { id }, data: { roleId: role.id } });
      // Idempotent: an account that now applies for leave gets this year's balances.
      if (becomesTracked) await this.ledger.ensureYearForTracked(tx, [id], this.currentYear());
      await this.audit.log(
        {
          actorId: actor.id,
          action: 'user.role_changed',
          entityType: 'User',
          entityId: id,
          metadata: { from: user.role.name, to: role.name },
        },
        tx,
      );
    });
    return this.get(id);
  }

  /**
   * Balances for a year. Tracked employees get missing rows (active types with a balance) created
   * on first view; staff accounts have no balances.
   */
  async balances(
    userId: string,
    year: number | undefined,
  ): Promise<{ year: number; balances: BalanceView[] }> {
    await this.get(userId);
    const y = year ?? this.currentYear();
    return this.ledger.listForUser(this.prisma, userId, y);
  }

  /** Adds / removes allocated days with a reason; stored as a BalanceAdjustment and audit-logged. */
  async adjustBalance(
    balanceId: number,
    dto: AdjustBalanceDto,
    actor: AuthUser,
  ): Promise<{ allocated: number }> {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        { id: number }[]
      >`SELECT id FROM "LeaveBalance" WHERE id = ${balanceId} FOR UPDATE`;
      if (rows.length === 0) throw new NotFoundException('Balance not found');
      const balance = await tx.leaveBalance.findUniqueOrThrow({ where: { id: balanceId } });
      const allocated = Number(balance.allocated) + dto.delta;
      if (allocated < 0) {
        throw new BadRequestException(
          `Allocation cannot go below zero (currently ${Number(balance.allocated)})`,
        );
      }
      if (allocated > 999) throw new BadRequestException('Allocation cannot exceed 999 days');
      await tx.leaveBalance.update({ where: { id: balanceId }, data: { allocated } });
      await tx.balanceAdjustment.create({
        data: { balanceId, changedById: actor.id, delta: dto.delta, reason: dto.reason },
      });
      await this.audit.log(
        {
          actorId: actor.id,
          action: 'balance.adjusted',
          entityType: 'LeaveBalance',
          entityId: balanceId,
          metadata: {
            userId: balance.userId,
            leaveTypeId: balance.leaveTypeId,
            year: balance.year,
            delta: dto.delta,
            reason: dto.reason,
            allocatedFrom: Number(balance.allocated),
            allocatedTo: allocated,
          },
        },
        tx,
      );
      return { allocated };
    });
  }

  /**
   * Links a staff account (role without leave.apply, e.g. HR/Admin) to the same person's employee
   * account (role with leave.apply), or unlinks it with null. One link per account, one hop only.
   */
  async setLinkedAccount(
    id: string,
    linkedUserId: string | null,
    actor: AuthUser,
  ): Promise<UserView> {
    const user = await this.get(id);
    if ((user.linkedAccount?.id ?? null) === linkedUserId) return user;
    if (linkedUserId !== null) {
      if (linkedUserId === id) {
        throw new BadRequestException('An account cannot be linked to itself');
      }
      if (user.isTracked) {
        throw new BadRequestException(
          'Only staff accounts (roles that do not apply for leave, e.g. HR or Admin) can have a linked employee account',
        );
      }
      if (user.linkedFrom) {
        throw new BadRequestException('This account is already linked from another account');
      }
      const target = await this.get(linkedUserId);
      if (!target.isTracked) {
        throw new BadRequestException(
          'The linked account must be an employee account (a role that applies for leave)',
        );
      }
      if (target.linkedFrom) {
        throw new ConflictException(
          `${target.email} is already linked to ${target.linkedFrom.email}`,
        );
      }
      if (target.linkedAccount) {
        throw new BadRequestException('The linked account cannot itself link to another account');
      }
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id }, data: { linkedUserId } });
      await this.audit.log(
        {
          actorId: actor.id,
          action: linkedUserId ? 'user.linked' : 'user.unlinked',
          entityType: 'User',
          entityId: id,
          metadata: { from: user.linkedAccount?.id ?? null, to: linkedUserId },
        },
        tx,
      );
    });
    return this.get(id);
  }

  private currentYear(): number {
    return todayInTimezone(this.settings.get('companyTimezone')).getUTCFullYear();
  }

  private async assertUnique(
    email: string | undefined,
    empCode: string | undefined,
    exceptId?: string,
  ): Promise<void> {
    if (email) {
      const clash = await this.prisma.user.findFirst({
        where: {
          email: { equals: email, mode: 'insensitive' },
          ...(exceptId ? { NOT: { id: exceptId } } : {}),
        },
      });
      if (clash) throw new ConflictException('A user with this email already exists');
    }
    if (empCode) {
      const clash = await this.prisma.user.findFirst({
        where: {
          empCode: { equals: empCode, mode: 'insensitive' },
          ...(exceptId ? { NOT: { id: exceptId } } : {}),
        },
      });
      if (clash) throw new ConflictException('A user with this Employee ID already exists');
    }
  }

  /** At least one active Admin must always remain. */
  private async assertAnotherActiveAdmin(tx: Db, exceptId: string): Promise<void> {
    const others = await tx.user.count({
      where: { isActive: true, id: { not: exceptId }, role: { name: SYSTEM_ROLES.ADMIN } },
    });
    if (others === 0) throw new ConflictException('At least one active Admin is required');
  }

  /** Ensures manager exists, is not self, and does not create a reporting cycle. */
  private async assertValidManager(managerId: string, employeeId?: string): Promise<void> {
    if (employeeId && managerId === employeeId) {
      throw new BadRequestException('An employee cannot be their own reporting manager');
    }
    let cursor: string | null = managerId;
    const seen = new Set<string>();
    while (cursor) {
      if (employeeId && cursor === employeeId) {
        throw new BadRequestException('Reporting manager hierarchy cannot form a cycle');
      }
      if (seen.has(cursor)) break;
      seen.add(cursor);
      const row: { id: string; managerId: string | null } | null =
        await this.prisma.user.findUnique({
          where: { id: cursor },
          select: { id: true, managerId: true },
        });
      if (!row) throw new BadRequestException('Choose a valid reporting manager');
      cursor = row.managerId;
    }
  }
}
