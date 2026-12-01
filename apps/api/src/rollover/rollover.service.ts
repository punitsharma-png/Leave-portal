import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService, type Db } from '../audit/audit.service';
import { BalanceLedgerService } from '../balances/balance-ledger.service';
import { todayInTimezone } from '../common/dates';
import { SYSTEM_ROLES } from '../common/permissions';
import { TRACKED_USER } from '../common/tracked';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { type CarryResult, computeCarry, rolloverMarkerKey } from './rollover';

export interface RolloverRow extends CarryResult {
  userId: string;
  empCode: string;
  name: string;
  department: string | null;
}

export interface RolloverMarker {
  at: string;
  byId: string;
  byName: string;
  trigger: 'manual' | 'cron';
  employees: number;
  carried: number;
  lapsed: number;
}

export interface RolloverPreview {
  fromYear: number;
  toYear: number;
  targetLeaveType: string;
  minDays: number;
  maxDays: number;
  /** leave types whose unused days count (carryForward = true, with a balance) */
  carryTypes: string[];
  rows: RolloverRow[];
  totals: { employees: number; unused: number; carried: number; lapsed: number };
  /** set when this year has already been rolled over (a second run is refused) */
  done: RolloverMarker | null;
  warnings: string[];
}

export type RolloverResult = RolloverPreview & { done: RolloverMarker };

/**
 * Year-end carry forward. Per tracked employee:
 *   unused  = sum over carry-forward types of max(0, allocated + carriedForward - used - pending)
 *   carried = clamp(unused, carryForwardMinDays, carryForwardMaxDays)
 * Next year's balances are created at the default allocation and `carried` is credited to the
 * carryForwardTargetLeaveType as carriedForward. Idempotent: a `rolloverDone:<year>` Setting row
 * is written in the same transaction, so a second run (even a concurrent one) is refused.
 */
@Injectable()
export class RolloverService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly ledger: BalanceLedgerService,
    private readonly audit: AuditService,
  ) {}

  /** December closes the current year; any other month rolls over last year. */
  defaultFromYear(): number {
    const today = this.today();
    return today.getUTCMonth() === 11 ? today.getUTCFullYear() : today.getUTCFullYear() - 1;
  }

  async status(fromYear = this.defaultFromYear()): Promise<{
    fromYear: number;
    toYear: number;
    done: RolloverMarker | null;
  }> {
    return { fromYear, toYear: fromYear + 1, done: await this.marker(fromYear) };
  }

  preview(fromYear = this.defaultFromYear()): Promise<RolloverPreview> {
    this.assertYear(fromYear);
    return this.plan(this.prisma, fromYear);
  }

  async run(
    fromYear: number,
    actor: { id: string; name: string },
    trigger: 'manual' | 'cron',
  ): Promise<RolloverResult> {
    this.assertYear(fromYear);
    try {
      return await this.prisma.$transaction(async (tx) => {
        // Serialise concurrent runs; the marker row is the idempotency key.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${7_406_000 + fromYear})`;
        const existing = await this.marker(fromYear, tx);
        if (existing) throw this.alreadyDone(fromYear, existing);

        const plan = await this.plan(tx, fromYear);
        const target = await tx.leaveType.findUniqueOrThrow({
          where: { name: plan.targetLeaveType },
        });
        const toYear = fromYear + 1;
        await this.ledger.ensureYearForTracked(
          tx,
          plan.rows.map((r) => r.userId),
          toYear,
        );
        for (const row of plan.rows) {
          await tx.leaveBalance.update({
            where: {
              userId_leaveTypeId_year: { userId: row.userId, leaveTypeId: target.id, year: toYear },
            },
            data: { carriedForward: row.carried },
          });
        }
        const done: RolloverMarker = {
          at: new Date().toISOString(),
          byId: actor.id,
          byName: actor.name,
          trigger,
          employees: plan.totals.employees,
          carried: plan.totals.carried,
          lapsed: plan.totals.lapsed,
        };
        await tx.setting.create({
          data: {
            key: rolloverMarkerKey(fromYear),
            value: done as unknown as Prisma.InputJsonObject,
            updatedBy: actor.id,
          },
        });
        await this.audit.log(
          {
            actorId: actor.id,
            action: 'balances.rollover',
            entityType: 'LeaveBalance',
            entityId: String(fromYear),
            metadata: {
              fromYear,
              toYear,
              trigger,
              targetLeaveType: plan.targetLeaveType,
              minDays: plan.minDays,
              maxDays: plan.maxDays,
              ...plan.totals,
            },
          },
          tx,
        );
        return { ...plan, done };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException(`The ${fromYear} rollover has already been done`);
      }
      throw error;
    }
  }

  /** Cron entry point: rolls over the default year once; later calls report it as done. */
  async runFromCron(): Promise<{
    fromYear: number;
    alreadyDone: boolean;
    result?: RolloverResult;
  }> {
    const fromYear = this.defaultFromYear();
    if (await this.marker(fromYear)) return { fromYear, alreadyDone: true };
    const admin = await this.prisma.user.findFirst({
      where: { isActive: true, role: { name: SYSTEM_ROLES.ADMIN } },
      orderBy: { createdAt: 'asc' },
      select: { id: true, name: true },
    });
    if (!admin) throw new UnprocessableEntityException('No active Admin to record the rollover');
    try {
      return { fromYear, alreadyDone: false, result: await this.run(fromYear, admin, 'cron') };
    } catch (error) {
      if (error instanceof ConflictException) return { fromYear, alreadyDone: true };
      throw error;
    }
  }

  async marker(fromYear: number, db: Db = this.prisma): Promise<RolloverMarker | null> {
    const row = await db.setting.findUnique({ where: { key: rolloverMarkerKey(fromYear) } });
    return row ? (row.value as unknown as RolloverMarker) : null;
  }

  private async plan(db: Db, fromYear: number): Promise<RolloverPreview> {
    const s = this.settings.getAll();
    const target = await db.leaveType.findUnique({
      where: { name: s.carryForwardTargetLeaveType },
    });
    if (!target || !target.isActive || !target.hasBalance) {
      throw new UnprocessableEntityException(
        `The carry-forward target "${s.carryForwardTargetLeaveType}" must be an active leave type with a balance`,
      );
    }
    const [types, users, done] = await Promise.all([
      db.leaveType.findMany({ where: { hasBalance: true }, orderBy: { id: 'asc' } }),
      db.user.findMany({
        where: TRACKED_USER,
        select: {
          id: true,
          empCode: true,
          name: true,
          department: true,
          balances: { where: { year: fromYear } },
        },
        orderBy: { name: 'asc' },
      }),
      this.marker(fromYear, db),
    ]);
    const carryTypes = types.filter((t) => t.carryForward);

    const rows: RolloverRow[] = users.map((u) => {
      const sources = carryTypes.map((t) => {
        const b = u.balances.find((x) => x.leaveTypeId === t.id);
        // No row for the year: nothing was used, so the default allocation was unused.
        return {
          leaveType: t.name,
          carryForward: true,
          allocated: b ? Number(b.allocated) : Number(t.defaultDays),
          carriedForward: b ? Number(b.carriedForward) : 0,
          used: b ? Number(b.used) : 0,
          pending: b ? Number(b.pending) : 0,
        };
      });
      return {
        userId: u.id,
        empCode: u.empCode,
        name: u.name,
        department: u.department,
        ...computeCarry(sources, s.carryForwardMinDays, s.carryForwardMaxDays),
      };
    });
    const sum = (k: 'unused' | 'carried' | 'lapsed'): number =>
      Math.round(rows.reduce((t, r) => t + r[k], 0) * 2) / 2;

    const warnings: string[] = [];
    const currentYear = this.today().getUTCFullYear();
    if (fromYear === currentYear) {
      warnings.push(
        `${fromYear} is not over yet. Leave approved or cancelled after the rollover will not change what was carried.`,
      );
    }
    if (carryTypes.length === 0) {
      warnings.push('No leave type is set to carry forward, so nothing will be carried.');
    }
    return {
      fromYear,
      toYear: fromYear + 1,
      targetLeaveType: target.name,
      minDays: s.carryForwardMinDays,
      maxDays: s.carryForwardMaxDays,
      carryTypes: carryTypes.map((t) => t.name),
      rows,
      totals: {
        employees: rows.length,
        unused: sum('unused'),
        carried: sum('carried'),
        lapsed: sum('lapsed'),
      },
      done,
      warnings,
    };
  }

  /** Last year at any time; the current year only in December (closing it early). */
  private assertYear(fromYear: number): void {
    const today = this.today();
    const current = today.getUTCFullYear();
    const allowed =
      fromYear === current - 1 || (fromYear === current && today.getUTCMonth() === 11);
    if (!allowed) {
      throw new BadRequestException(
        `Only ${current - 1}${today.getUTCMonth() === 11 ? ` or ${current}` : ''} can be rolled over now`,
      );
    }
  }

  private alreadyDone(fromYear: number, marker: RolloverMarker): ConflictException {
    return new ConflictException({
      message: `The ${fromYear} rollover was already done on ${marker.at.slice(0, 10)} by ${marker.byName}`,
      details: [`${marker.carried} day(s) carried for ${marker.employees} employee(s)`],
    });
  }

  private today(): Date {
    return todayInTimezone(this.settings.get('companyTimezone'));
  }
}
