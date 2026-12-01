import { Injectable } from '@nestjs/common';
import type { Db } from '../audit/audit.service';
import { TRACKED_USER } from '../common/tracked';

export type BalanceField = 'pending' | 'used';

/**
 * The only place that moves leave balance numbers. Always called inside the caller's transaction.
 * remaining = allocated + carriedForward - used - pending
 * Leave types without a balance (hasBalance = false, e.g. Unpaid) are never touched: every call
 * for them is a no-op, so callers need no special case. WFH has no leave type and never gets here.
 */
@Injectable()
export class BalanceLedgerService {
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
    const type = await tx.leaveType.findUniqueOrThrow({
      where: { id: leaveTypeId },
      select: { defaultDays: true, hasBalance: true },
    });
    if (!type.hasBalance) return;

    await tx.leaveBalance.createMany({
      data: [{ userId, leaveTypeId, year, allocated: type.defaultDays }],
      skipDuplicates: true,
    });
  }

  /**
   * Idempotent: gives each listed user that is a tracked employee (active, role has leave.apply)
   * a balance row for `year` for every active leave type that has a balance. Returns rows created.
   */
  async ensureYearForTracked(tx: Db, userIds: string[], year: number): Promise<number> {
    if (userIds.length === 0) return 0;
    const [users, types] = await Promise.all([
      tx.user.findMany({ where: { id: { in: userIds }, ...TRACKED_USER }, select: { id: true } }),
      tx.leaveType.findMany({ where: { isActive: true, hasBalance: true } }),
    ]);
    const { count } = await tx.leaveBalance.createMany({
      data: users.flatMap((u) =>
        types.map((t) => ({ userId: u.id, leaveTypeId: t.id, year, allocated: t.defaultDays })),
      ),
      skipDuplicates: true,
    });
    return count;
  }
}
