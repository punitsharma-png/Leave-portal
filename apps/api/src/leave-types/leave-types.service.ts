import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { LeaveType } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { todayInTimezone } from '../common/dates';
import { TRACKED_USER } from '../common/tracked';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import type { CreateLeaveTypeDto, UpdateLeaveTypeDto } from './leave-types.dto';

export interface LeaveTypeView {
  id: number;
  name: string;
  /** yearly quota (0 for types without a balance) */
  defaultDays: number;
  /** false: no quota, never touches balances (e.g. Unpaid); fixed when the type is created */
  hasBalance: boolean;
  isPaid: boolean;
  /** unused days of this type carry forward at the year-end rollover */
  carryForward: boolean;
  isActive: boolean;
}

// maxCarryDays is no longer used: the global carryForwardMaxDays/MinDays settings apply.
const toView = (t: LeaveType): LeaveTypeView => ({
  id: t.id,
  name: t.name,
  defaultDays: Number(t.defaultDays),
  hasBalance: t.hasBalance,
  isPaid: t.isPaid,
  carryForward: t.carryForward,
  isActive: t.isActive,
});

/** A type without a balance has no quota and nothing to carry. */
function assertNoQuota(hasBalance: boolean, defaultDays: number, carryForward: boolean): void {
  if (hasBalance) return;
  if (defaultDays !== 0) {
    throw new BadRequestException('A leave type without a balance must have 0 default days');
  }
  if (carryForward) {
    throw new BadRequestException('A leave type without a balance cannot carry days forward');
  }
}

@Injectable()
export class LeaveTypesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  async list(includeInactive: boolean): Promise<LeaveTypeView[]> {
    const types = await this.prisma.leaveType.findMany({
      where: includeInactive ? {} : { isActive: true },
      orderBy: { id: 'asc' },
    });
    return types.map(toView);
  }

  /** Creates the type; a type with a balance gives every tracked employee this year's balance. */
  async create(dto: CreateLeaveTypeDto, actorId: string): Promise<LeaveTypeView> {
    const hasBalance = dto.hasBalance ?? true;
    assertNoQuota(hasBalance, dto.defaultDays, dto.carryForward ?? false);
    await this.assertNameFree(dto.name);
    const year = this.currentYear();
    const created = await this.prisma.$transaction(async (tx) => {
      const type = await tx.leaveType.create({
        data: {
          name: dto.name,
          defaultDays: dto.defaultDays,
          hasBalance,
          isPaid: dto.isPaid ?? true,
          carryForward: dto.carryForward ?? false,
        },
      });
      const users = hasBalance
        ? await tx.user.findMany({ where: TRACKED_USER, select: { id: true } })
        : [];
      await tx.leaveBalance.createMany({
        data: users.map((u) => ({
          userId: u.id,
          leaveTypeId: type.id,
          year,
          allocated: dto.defaultDays,
        })),
        skipDuplicates: true,
      });
      await this.audit.log(
        {
          actorId,
          action: 'leaveType.created',
          entityType: 'LeaveType',
          entityId: type.id,
          metadata: { ...toView(type), balancesCreated: users.length, year },
        },
        tx,
      );
      return type;
    });
    return toView(created);
  }

  async update(id: number, dto: UpdateLeaveTypeDto, actorId: string): Promise<LeaveTypeView> {
    const existing = await this.prisma.leaveType.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Leave type not found');
    if (dto.name !== undefined && dto.name !== existing.name)
      await this.assertNameFree(dto.name, id);
    assertNoQuota(
      existing.hasBalance,
      dto.defaultDays ?? Number(existing.defaultDays),
      dto.carryForward ?? existing.carryForward,
    );
    const isTarget = existing.name === this.settings.get('carryForwardTargetLeaveType');
    if (isTarget && dto.isActive === false) {
      throw new ConflictException(
        `${existing.name} receives carried-forward days. Choose another carry-forward target in Settings first.`,
      );
    }
    const year = this.currentYear();

    const updated = await this.prisma.$transaction(async (tx) => {
      const type = await tx.leaveType.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.defaultDays !== undefined ? { defaultDays: dto.defaultDays } : {}),
          ...(dto.isPaid !== undefined ? { isPaid: dto.isPaid } : {}),
          ...(dto.carryForward !== undefined ? { carryForward: dto.carryForward } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
      });
      if (type.name !== existing.name) {
        await this.settings.renameLeaveTypeTarget(tx, existing.name, type.name, actorId);
      }
      let balancesUpdated = 0;
      if (dto.applyToCurrentYear && dto.defaultDays !== undefined && existing.hasBalance) {
        const res = await tx.leaveBalance.updateMany({
          where: { leaveTypeId: id, year },
          data: { allocated: dto.defaultDays },
        });
        balancesUpdated = res.count;
      }
      await this.audit.log(
        {
          actorId,
          action: 'leaveType.updated',
          entityType: 'LeaveType',
          entityId: id,
          metadata: {
            from: { ...toView(existing) },
            to: { ...toView(type) },
            ...(dto.applyToCurrentYear ? { appliedToYear: year, balancesUpdated } : {}),
          },
        },
        tx,
      );
      return type;
    });
    return toView(updated);
  }

  private currentYear(): number {
    return todayInTimezone(this.settings.get('companyTimezone')).getUTCFullYear();
  }

  private async assertNameFree(name: string, exceptId?: number): Promise<void> {
    const clash = await this.prisma.leaveType.findFirst({
      where: {
        name: { equals: name, mode: 'insensitive' },
        ...(exceptId ? { NOT: { id: exceptId } } : {}),
      },
    });
    if (clash) throw new ConflictException(`A leave type named "${clash.name}" already exists`);
  }
}
