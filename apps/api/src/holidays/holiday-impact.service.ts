import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService, type Db } from '../audit/audit.service';
import { BalanceLedgerService } from '../balances/balance-ledger.service';
import { toIsoDate, workingDaysByYear } from '../common/dates';
import { SettingsService } from '../settings/settings.service';
import { monthsTouched, WfhLimitService } from '../requests/wfh-limit.service';
import { HolidayCalendarService } from './holiday-calendar.service';

/** A date whose holiday status changed: `isHoliday` is the status AFTER the change. */
export interface HolidayChange {
  date: Date;
  isHoliday: boolean;
}

export interface AffectedRequest {
  requestId: string;
  employee: { id: string; name: string; empCode: string };
  type: 'LEAVE' | 'WFH';
  startDate: string;
  endDate: string;
}

export interface HolidayImpact {
  /** PENDING requests whose working-day count was recalculated */
  recalculated: (AffectedRequest & { fromDays: number; toDays: number })[];
  /** APPROVED requests that include a changed date; they keep their original count (notice for HR) */
  approvedUnchanged: AffectedRequest[];
}

@Injectable()
export class HolidayImpactService {
  constructor(
    private readonly calendar: HolidayCalendarService,
    private readonly ledger: BalanceLedgerService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly wfhLimit: WfhLimitService,
  ) {}

  /** Must run inside the transaction that changed the holidays, after the change was written. */
  async apply(tx: Db, changes: HolidayChange[], actorId: string): Promise<HolidayImpact> {
    if (changes.length === 0) return { recalculated: [], approvedUnchanged: [] };
    const changedIso = new Set(changes.map((c) => toIsoDate(c.date)));
    const times = changes.map((c) => c.date.getTime());
    const min = toIsoDate(new Date(Math.min(...times)));
    const max = toIsoDate(new Date(Math.max(...times)));

    // Lock candidate requests so an approval cannot run concurrently with the recalculation.
    const locked = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT id FROM "Request"
      WHERE status IN ('PENDING', 'APPROVED')
        AND "startDate" <= ${max}::date AND "endDate" >= ${min}::date
      ORDER BY id
      FOR UPDATE`);
    if (locked.length === 0) return { recalculated: [], approvedUnchanged: [] };

    const requests = await tx.request.findMany({
      where: { id: { in: locked.map((r) => r.id) } },
      include: { user: { select: { id: true, name: true, empCode: true } } },
      orderBy: { startDate: 'asc' },
    });
    const touches = (start: Date, end: Date): boolean =>
      [...changedIso].some((iso) => iso >= toIsoDate(start) && iso <= toIsoDate(end));
    const affected = requests.filter((r) => touches(r.startDate, r.endDate));
    if (affected.length === 0) return { recalculated: [], approvedUnchanged: [] };

    const weekendDays = this.settings.get('weekendDays');
    const impact: HolidayImpact = { recalculated: [], approvedUnchanged: [] };

    for (const r of affected) {
      const summary: AffectedRequest = {
        requestId: r.id,
        employee: r.user,
        type: r.type,
        startDate: toIsoDate(r.startDate),
        endDate: toIsoDate(r.endDate),
      };
      if (r.status === 'APPROVED') {
        impact.approvedUnchanged.push(summary);
        continue;
      }

      // Holidays as they are now (the change is already written in this transaction).
      const rules = await this.calendar.rulesFor(r.startDate, r.endDate, tx);
      const after = workingDaysByYear(r.startDate, r.endDate, rules, r.isHalfDay);
      // Holidays as they were: flip back every changed date.
      const beforeHolidays = new Set(rules.holidays);
      for (const c of changes) {
        const iso = toIsoDate(c.date);
        if (c.isHoliday) beforeHolidays.delete(iso);
        else beforeHolidays.add(iso);
      }
      const before = workingDaysByYear(
        r.startDate,
        r.endDate,
        { weekendDays, holidays: beforeHolidays },
        r.isHalfDay,
      );

      const toDays = sum(after);
      const fromDays = Number(r.totalDays);
      if (toDays === fromDays) continue;

      await tx.request.update({ where: { id: r.id }, data: { totalDays: toDays } });
      if (r.type === 'WFH') {
        await this.wfhLimit.recompute(tx, r.userId, monthsTouched(r));
      }

      if (r.type === 'LEAVE' && r.leaveTypeId !== null) {
        const delta = new Map<number, number>();
        for (const year of new Set([...before.keys(), ...after.keys()])) {
          const d = (after.get(year) ?? 0) - (before.get(year) ?? 0);
          if (d !== 0) delta.set(year, d);
        }
        await this.ledger.apply(tx, {
          userId: r.userId,
          leaveTypeId: r.leaveTypeId,
          byYear: delta,
          field: 'pending',
          sign: 1,
        });
      }
      await this.audit.log(
        {
          actorId,
          action: 'request.recalculated',
          entityType: 'Request',
          entityId: r.id,
          metadata: { reason: 'holiday calendar changed', fromDays, toDays },
        },
        tx,
      );
      impact.recalculated.push({ ...summary, fromDays, toDays });
    }
    return impact;
  }
}

function sum(byYear: Map<number, number>): number {
  let total = 0;
  for (const v of byYear.values()) total += v;
  return total;
}
