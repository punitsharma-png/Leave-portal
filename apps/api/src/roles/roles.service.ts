import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { todayInTimezone } from '../common/dates';
import {
  isPermission,
  isStaffSystemRole,
  type Permission,
  STAFF_FORBIDDEN_PERMISSIONS,
  TRACKED_PERMISSION,
} from '../common/permissions';
import { BalanceLedgerService } from '../balances/balance-ledger.service';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { rolesInRouting } from '../settings/settings.validators';
import type { CreateRoleDto, UpdateRoleDto } from './dto/role.dto';

export interface RoleView {
  id: number;
  name: string;
  description: string | null;
  permissions: Permission[];
  isSystem: boolean;
  userCount: number;
}

@Injectable()
export class RolesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly ledger: BalanceLedgerService,
  ) {}

  async list(): Promise<RoleView[]> {
    const roles = await this.prisma.role.findMany({
      orderBy: [{ isSystem: 'desc' }, { name: 'asc' }],
      include: { _count: { select: { users: true } } },
    });
    return roles.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      permissions: r.permissions.filter(isPermission),
      isSystem: r.isSystem,
      userCount: r._count.users,
    }));
  }

  async create(dto: CreateRoleDto, actorId: string): Promise<RoleView> {
    assertAllowedFor(dto.name, dto.permissions);
    await this.assertNameFree(dto.name);
    const role = await this.prisma.$transaction(async (tx) => {
      const created = await tx.role.create({
        data: {
          name: dto.name,
          description: dto.description ?? null,
          permissions: dto.permissions,
        },
      });
      await this.audit.log(
        {
          actorId,
          action: 'role.created',
          entityType: 'Role',
          entityId: created.id,
          metadata: { name: created.name, permissions: created.permissions },
        },
        tx,
      );
      return created;
    });
    return this.view(role.id);
  }

  async update(id: number, dto: UpdateRoleDto, actorId: string): Promise<RoleView> {
    const role = await this.findOrThrow(id);
    if (dto.permissions) assertAllowedFor(role.name, dto.permissions);
    if (role.isSystem) throw new ForbiddenException('System roles are read-only');
    const wasTracked = role.permissions.includes(TRACKED_PERMISSION);
    const isTracked = (dto.permissions ?? role.permissions).includes(TRACKED_PERMISSION);
    if (wasTracked !== isTracked) await this.assertTrackingChangeSafe(id, isTracked);
    const renaming = dto.name !== undefined && dto.name !== role.name;
    if (renaming && dto.name) await this.assertNameFree(dto.name, id);

    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.role.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.description !== undefined ? { description: dto.description } : {}),
          ...(dto.permissions !== undefined ? { permissions: dto.permissions } : {}),
        },
      });
      if (renaming) await this.settings.renameRoleInRouting(tx, role.name, updated.name, actorId);
      // Users of a role that now applies for leave get this year's balances.
      if (!wasTracked && isTracked) {
        const users = await tx.user.findMany({ where: { roleId: id }, select: { id: true } });
        const year = todayInTimezone(this.settings.get('companyTimezone')).getUTCFullYear();
        await this.ledger.ensureYearForTracked(
          tx,
          users.map((u) => u.id),
          year,
        );
      }
      await this.audit.log(
        {
          actorId,
          action: 'role.updated',
          entityType: 'Role',
          entityId: id,
          metadata: {
            from: { name: role.name, description: role.description, permissions: role.permissions },
            to: {
              name: updated.name,
              description: updated.description,
              permissions: updated.permissions,
            },
          },
        },
        tx,
      );
    });
    return this.view(id);
  }

  async remove(id: number, actorId: string): Promise<void> {
    const role = await this.findOrThrow(id);
    if (role.isSystem) throw new ForbiddenException('System roles cannot be deleted');
    const userCount = await this.prisma.user.count({ where: { roleId: id } });
    if (userCount > 0) {
      throw new ConflictException(
        `This role still has ${userCount} user(s). Assign them another role first.`,
      );
    }
    if (rolesInRouting(this.settings.get('approvalRouting')).has(role.name)) {
      throw new ConflictException(
        'This role is used in approval routing. Remove it from Settings > Approval routing first.',
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.role.delete({ where: { id } });
      await this.audit.log(
        {
          actorId,
          action: 'role.deleted',
          entityType: 'Role',
          entityId: id,
          metadata: { name: role.name },
        },
        tx,
      );
    });
  }

  private async view(id: number): Promise<RoleView> {
    const role = (await this.list()).find((r) => r.id === id);
    if (!role) throw new NotFoundException('Role not found');
    return role;
  }

  private async findOrThrow(id: number) {
    const role = await this.prisma.role.findUnique({ where: { id } });
    if (!role) throw new NotFoundException('Role not found');
    return role;
  }

  /** Role names are unique ignoring case, so "hr" cannot shadow "HR" in routing. */
  /**
   * Linked accounts pair a staff account (no leave.apply) with an employee account (leave.apply).
   * A role may not flip leave.apply while one of its users is on the wrong side of such a pair.
   */
  private async assertTrackingChangeSafe(roleId: number, becomesTracked: boolean): Promise<void> {
    const clash = await this.prisma.user.count({
      where: becomesTracked
        ? { roleId, linkedUserId: { not: null } }
        : { roleId, linkedFrom: { isNot: null } },
    });
    if (clash > 0) {
      throw new ConflictException(
        becomesTracked
          ? `${clash} user(s) of this role are staff accounts with a linked employee account. Unlink them first.`
          : `${clash} user(s) of this role are linked employee accounts of HR/Admin staff. Unlink them first.`,
      );
    }
  }

  private async assertNameFree(name: string, exceptId?: number): Promise<void> {
    const clash = await this.prisma.role.findFirst({
      where: {
        name: { equals: name, mode: 'insensitive' },
        ...(exceptId ? { NOT: { id: exceptId } } : {}),
      },
    });
    if (clash) throw new ConflictException(`A role named "${clash.name}" already exists`);
  }
}

/** The HR and ADMIN system roles may never apply for leave (their people use a linked account). */
export function assertAllowedFor(roleName: string, permissions: readonly string[]): void {
  if (!isStaffSystemRole(roleName)) return;
  const forbidden = permissions.filter((p) =>
    (STAFF_FORBIDDEN_PERMISSIONS as readonly string[]).includes(p),
  );
  if (forbidden.length > 0) {
    throw new BadRequestException(
      `${roleName} cannot be granted ${forbidden.join(', ')}: HR and Admin people apply from their linked employee account`,
    );
  }
}
