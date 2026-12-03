import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { CompOffStatus, Prisma } from '@prisma/client';
import { DomainEventsService } from '../events/domain-events.service';
import {
  CompOffApprovedEvent,
  CompOffRejectedEvent,
  CompOffSubmittedEvent,
} from '../events/comp-off.event';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { ApprovalRoutingService } from '../approvals/approval-routing.service';
import { BalanceLedgerService } from '../balances/balance-ledger.service';
import { isWorkingDay, parseIsoDate, todayInTimezone, toIsoDate } from '../common/dates';
import { HolidayCalendarService } from '../holidays/holiday-calendar.service';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import type { CreateCompOffDto } from './dto/comp-off.dto';

const COMP_OFF_INCLUDE = {
  user: { select: { id: true, empCode: true, name: true, department: true } },
  decidedBy: { select: { id: true, name: true } },
} satisfies Prisma.CompOffGrantInclude;

type CompOffRow = Prisma.CompOffGrantGetPayload<{ include: typeof COMP_OFF_INCLUDE }>;

export interface CompOffView {
  id: string;
  workDate: string;
  days: number;
  reason: string;
  status: CompOffStatus;
  decisionNote: string | null;
  decidedAt: string | null;
  createdAt: string;
  user: { id: string; empCode: string; name: string; department: string | null };
  decidedBy: { id: string; name: string } | null;
}

const toView = (row: CompOffRow): CompOffView => ({
  id: row.id,
  workDate: toIsoDate(row.workDate),
  days: Number(row.days),
  reason: row.reason,
  status: row.status,
  decisionNote: row.decisionNote,
  decidedAt: row.decidedAt ? row.decidedAt.toISOString() : null,
  createdAt: row.createdAt.toISOString(),
  user: row.user,
  decidedBy: row.decidedBy,
});

@Injectable()
export class CompOffService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly calendar: HolidayCalendarService,
    private readonly routing: ApprovalRoutingService,
    private readonly ledger: BalanceLedgerService,
    private readonly audit: AuditService,
    private readonly events: DomainEventsService,
  ) {}

  async claim(actor: AuthUser, dto: CreateCompOffDto): Promise<CompOffView> {
    if (!this.settings.get('compOffEnabled')) {
      throw new ForbiddenException('Comp-off claims are disabled');
    }
    if (dto.days !== 0.5 && dto.days !== 1) {
      throw new BadRequestException('Comp-off days must be 0.5 or 1');
    }
    const workDate = parseIsoDate(dto.workDate);
    const today = todayInTimezone(this.settings.get('companyTimezone'));
    if (workDate > today) {
      throw new BadRequestException('Comp-off can only be claimed for today or a past date');
    }
    const rules = await this.calendar.rulesFor(workDate, workDate);
    if (isWorkingDay(workDate, rules)) {
      throw new BadRequestException(
        'Comp-off can only be claimed for a weekend or company holiday',
      );
    }

    try {
      const submitted: { event?: CompOffSubmittedEvent } = {};
      const created = await this.prisma.$transaction(async (tx) => {
        const row = await tx.compOffGrant.create({
          data: {
            userId: actor.id,
            workDate,
            days: dto.days,
            reason: dto.reason,
          },
          include: COMP_OFF_INCLUDE,
        });
        await this.audit.log(
          {
            actorId: actor.id,
            action: 'compoff.claimed',
            entityType: 'CompOffGrant',
            entityId: row.id,
            metadata: { workDate: dto.workDate, days: dto.days, reason: dto.reason },
          },
          tx,
        );
        // In-app rows for HR and Admin commit with the claim (or not at all).
        submitted.event = new CompOffSubmittedEvent(row.id, actor.id, actor.id);
        await this.events.recordInTx(tx, submitted.event);
        return row;
      });
      // After commit: email and live delivery. Never affects the claim.
      if (submitted.event) this.events.publish(submitted.event);
      return toView(created);
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') {
        throw new ConflictException(`You already submitted a comp-off claim for ${dto.workDate}`);
      }
      throw error;
    }
  }

  async mine(actor: AuthUser): Promise<CompOffView[]> {
    const rows = await this.prisma.compOffGrant.findMany({
      where: { userId: actor.id },
      include: COMP_OFF_INCLUDE,
      orderBy: [{ workDate: 'desc' }],
    });
    return rows.map(toView);
  }

  async list(actor: AuthUser, status: CompOffStatus = 'PENDING'): Promise<CompOffView[]> {
    const decidable = await this.routing.decidableCompOffWhere(actor);
    if (!decidable) return [];
    const rows = await this.prisma.compOffGrant.findMany({
      where: {
        status,
        ...decidable.where,
      },
      include: COMP_OFF_INCLUDE,
      orderBy: status === 'PENDING' ? [{ createdAt: 'asc' }] : [{ decidedAt: 'desc' }],
      take: 200,
    });
    return rows.map(toView);
  }

  async approve(id: string, actor: AuthUser, note?: string): Promise<CompOffView> {
    const decided: { event?: CompOffApprovedEvent } = {};
    const view = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM "CompOffGrant" WHERE id = ${id} FOR UPDATE`;
      if (locked.length === 0) throw new NotFoundException('Comp-off claim not found');

      const claim = await tx.compOffGrant.findUniqueOrThrow({
        where: { id },
        include: COMP_OFF_INCLUDE,
      });
      if (claim.status !== 'PENDING') {
        throw new ConflictException(`This comp-off claim is already ${claim.status.toLowerCase()}`);
      }

      const requester = await this.routing.requester(claim.userId, tx);
      const check = await this.routing.check(actor, requester, tx);
      if (!check.allowed) throw new BadRequestException(check.reason);

      const targetName = this.settings.get('carryForwardTargetLeaveType');
      const targetType = await tx.leaveType.findUnique({ where: { name: targetName } });
      if (!targetType || !targetType.isActive || !targetType.hasBalance) {
        throw new UnprocessableEntityException(
          `Target leave type "${targetName}" must be active with a balance to credit comp-off`,
        );
      }

      const creditYear = claim.workDate.getUTCFullYear();
      await this.ledger.ensureRow(tx, claim.userId, targetType.id, creditYear);
      const balance = await tx.leaveBalance.update({
        where: {
          userId_leaveTypeId_year: {
            userId: claim.userId,
            leaveTypeId: targetType.id,
            year: creditYear,
          },
        },
        data: { allocated: { increment: Number(claim.days) } },
      });

      await tx.balanceAdjustment.create({
        data: {
          balanceId: balance.id,
          changedById: actor.id,
          delta: Number(claim.days),
          reason: `Comp-off approved for ${toIsoDate(claim.workDate)}: ${claim.reason}`,
        },
      });

      const updated = await tx.compOffGrant.update({
        where: { id },
        data: {
          status: 'APPROVED',
          leaveTypeId: targetType.id,
          decidedById: actor.id,
          decidedAt: new Date(),
          decisionNote: note ?? null,
        },
        include: COMP_OFF_INCLUDE,
      });

      await this.audit.log(
        {
          actorId: actor.id,
          action: 'compoff.approved',
          entityType: 'CompOffGrant',
          entityId: id,
          metadata: {
            userId: claim.userId,
            workDate: toIsoDate(claim.workDate),
            days: Number(claim.days),
            creditedTo: targetType.name,
            year: creditYear,
          },
        },
        tx,
      );
      // The employee's in-app row commits with the decision (or not at all).
      decided.event = new CompOffApprovedEvent(id, claim.userId, actor.id);
      await this.events.recordInTx(tx, decided.event);
      return toView(updated);
    });
    // After commit: email and live delivery. Never affects the decision.
    if (decided.event) this.events.publish(decided.event);
    return view;
  }

  async reject(id: string, actor: AuthUser, note: string): Promise<CompOffView> {
    const decided: { event?: CompOffRejectedEvent } = {};
    const view = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM "CompOffGrant" WHERE id = ${id} FOR UPDATE`;
      if (locked.length === 0) throw new NotFoundException('Comp-off claim not found');

      const claim = await tx.compOffGrant.findUniqueOrThrow({ where: { id } });
      if (claim.status !== 'PENDING') {
        throw new ConflictException(`This comp-off claim is already ${claim.status.toLowerCase()}`);
      }

      const requester = await this.routing.requester(claim.userId, tx);
      const check = await this.routing.check(actor, requester, tx);
      if (!check.allowed) throw new BadRequestException(check.reason);

      const updated = await tx.compOffGrant.update({
        where: { id },
        data: {
          status: 'REJECTED',
          decidedById: actor.id,
          decidedAt: new Date(),
          decisionNote: note,
        },
        include: COMP_OFF_INCLUDE,
      });

      await this.audit.log(
        {
          actorId: actor.id,
          action: 'compoff.rejected',
          entityType: 'CompOffGrant',
          entityId: id,
          metadata: { userId: claim.userId, workDate: toIsoDate(claim.workDate), note },
        },
        tx,
      );
      decided.event = new CompOffRejectedEvent(id, claim.userId, actor.id);
      await this.events.recordInTx(tx, decided.event);
      return toView(updated);
    });
    if (decided.event) this.events.publish(decided.event);
    return view;
  }
}
