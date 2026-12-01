import { Injectable, Optional } from '@nestjs/common';
import type { Db } from '../audit/audit.service';
import { TRACKED_USER } from '../common/tracked';
import { SettingsService } from '../settings/settings.service';
import { proRatedAllocation } from './pro-rata';

export type BalanceField = 'pending' | 'used';

export interface BalanceHistoryView {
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

/**
 * The only place that moves leave balance numbers. Always called inside the caller's transaction.
 * remaining = allocated + carriedForward - used - pending
 * Leave types without a balance (hasBalance = false, e.g. Unpaid) are never touched: every call
 * for them is a no-op, so callers need no special case. WFH has no leave type and never gets here.
 */
@Injectable()
export class BalanceLedgerService {
  constructor(@Optional() private readonly settings?: SettingsService) {}

  private prorateEnabled(): boolean {
    return this.settings?.get('prorateNewJoinerBalances') ?? false;
  }

  /**
   * Adds `sign * days` to `field` for each year in `byYear`.
   * Creates the year's balance row (with the leave type's default allocation) if it is missing.
   */
  async apply(
    tx: Db,
    params: {
      userId: string;
      leaveTypeId: number;
      byYear: ReadonlyMap<number, number>;
      field: BalanceField;
      sign: 1 | -1;
    },
  ): Promise<void> {
    const { userId, leaveTypeId, byYear, field, sign } = params;
    const type = await tx.leaveType.findUniqueOrThrow({
      where: { id: leaveTypeId },
      select: { hasBalance: true },
    });
    if (!type.hasBalance) return;
    for (const [year, days] of byYear) {
      if (days === 0) continue;
      await this.ensureRow(tx, userId, leaveTypeId, year);
      const delta = sign * days;
      await tx.leaveBalance.update({
        where: { userId_leaveTypeId_year: { userId, leaveTypeId, year } },
        data:
          field === 'pending' ? { pending: { increment: delta } } : { used: { increment: delta } },
      });
    }
  }

  async ensureRow(tx: Db, userId: string, leaveTypeId: number, year: number): Promise<void> {
    const [type, user] = await Promise.all([
      tx.leaveType.findUniqueOrThrow({
        where: { id: leaveTypeId },
        select: { defaultDays: true, hasBalance: true },
      }),
      tx.user.findUnique({ where: { id: userId }, select: { joiningDate: true } }),
    ]);
    if (!type.hasBalance) return;

    const allocated = proRatedAllocation(
      Number(type.defaultDays),
      user?.joiningDate,
      year,
      this.prorateEnabled(),
    );

    await tx.leaveBalance.createMany({
      data: [{ userId, leaveTypeId, year, allocated }],
      skipDuplicates: true,
    });
  }

  /**
   * Idempotent: gives each listed user that is a tracked employee (active, role has leave.apply)
   * a balance row for `year` for every active leave type that has a balance. Returns rows created.
   */
  async ensureYearForTracked(tx: Db, userIds: string[], year: number): Promise<number> {
    if (userIds.length === 0) return 0;
    const prorate = this.prorateEnabled();
    const [users, types] = await Promise.all([
      tx.user.findMany({
        where: { id: { in: userIds }, ...TRACKED_USER },
        select: { id: true, joiningDate: true },
      }),
      tx.leaveType.findMany({ where: { isActive: true, hasBalance: true } }),
    ]);
    const { count } = await tx.leaveBalance.createMany({
      data: users.flatMap((u) =>
        types.map((t) => ({
          userId: u.id,
          leaveTypeId: t.id,
          year,
          allocated: proRatedAllocation(Number(t.defaultDays), u.joiningDate, year, prorate),
        })),
      ),
      skipDuplicates: true,
    });
    return count;
  }

  /** Returns a tracked user's balances for `year` with chronological adjustment history. */
  async listForUser(
    prisma: { $transaction: <T>(fn: (tx: Db) => Promise<T>) => Promise<T> } & Db,
    userId: string,
    year: number,
  ): Promise<{ year: number; balances: BalanceHistoryView[] }> {
    await prisma.$transaction((tx) => this.ensureYearForTracked(tx, [userId], year));
    const rows = await prisma.leaveBalance.findMany({
      where: { userId, year },
      include: { leaveType: true, adjustments: { orderBy: { createdAt: 'desc' } } },
      orderBy: { leaveTypeId: 'asc' },
    });
    const changerIds = [...new Set(rows.flatMap((r) => r.adjustments.map((a) => a.changedById)))];
    const changers =
      changerIds.length > 0
        ? await prisma.user.findMany({
            where: { id: { in: changerIds } },
            select: { id: true, name: true },
          })
        : [];
    const nameOf = new Map(changers.map((c) => [c.id, c.name]));
    return {
      year,
      balances: rows.map((b) => ({
        id: b.id,
        leaveTypeId: b.leaveTypeId,
        leaveType: b.leaveType.name,
        leaveTypeActive: b.leaveType.isActive,
        year: b.year,
        allocated: Number(b.allocated),
        carriedForward: Number(b.carriedForward),
        used: Number(b.used),
        pending: Number(b.pending),
        remaining:
          Number(b.allocated) + Number(b.carriedForward) - Number(b.used) - Number(b.pending),
        adjustments: b.adjustments.map((a) => ({
          id: a.id,
          delta: Number(a.delta),
          reason: a.reason,
          createdAt: a.createdAt.toISOString(),
          changedBy: nameOf.get(a.changedById) ?? 'Unknown',
        })),
      })),
    };
  }
}
