import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { Db } from '../audit/audit.service';
import { addDays, toIsoDate } from '../common/dates';
import { HolidayCalendarService } from '../holidays/holiday-calendar.service';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { activeWfhLimit, computeWfhFlags, type WfhMonthUsage, wfhUsage } from './wfh-limit';

export interface WfhLimitInfo {
  limit: number;
  exceeds: boolean;
  months: WfhMonthUsage[];
}

const ACTIVE = { in: ['PENDING', 'APPROVED'] as ('PENDING' | 'APPROVED')[] };

/**
 * Keeps Request.exceedsWfhLimit right as requests change, and builds the approver-card details.
 * Each request is measured against the user's active WFH submitted before it (see wfh-limit.ts).
 */
@Injectable()
export class WfhLimitService implements OnModuleInit {
  private readonly logger = new Logger(WfhLimitService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly calendar: HolidayCalendarService,
  ) {}

  onModuleInit(): void {
    // A different limit or mode changes which active requests are over it.
    this.settings.onChange(async (keys) => {
      if (keys.includes('wfhMonthlyLimit') || keys.includes('wfhLimitMode')) {
        const updated = await this.recomputeAll();
        this.logger.log(`WFH limit changed: ${updated} request flag(s) updated`);
      }
    });
  }

  /** "YYYY-MM" months a request touches (calendar months, working days or not). */
  static monthsOf(span: { startDate: Date; endDate: Date }): string[] {
    const out: string[] = [];
    let d = new Date(Date.UTC(span.startDate.getUTCFullYear(), span.startDate.getUTCMonth(), 1));
    while (d <= span.endDate) {
      out.push(toIsoDate(d).slice(0, 7));
      d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
    }
    return out;
  }

  /** Recomputes the flags of a user's active WFH requests touching these months. */
  async recompute(tx: Db, userId: string, months: string[]): Promise<number> {
    if (months.length === 0) return 0;
    const sorted = [...new Set(months)].sort();
    const from = new Date(`${sorted[0]}-01T00:00:00Z`);
    const last = new Date(`${sorted[sorted.length - 1]}-01T00:00:00Z`);
    const to = addDays(new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth() + 1, 1)), -1);
    const items = await tx.request.findMany({
      where: {
        userId,
        type: 'WFH',
        status: ACTIVE,
        startDate: { lte: to },
        endDate: { gte: from },
      },
      select: {
        id: true,
        createdAt: true,
        startDate: true,
        endDate: true,
        isHalfDay: true,
        exceedsWfhLimit: true,
      },
    });
    return this.applyFlags(tx, items);
  }

  /** Recomputes every active WFH request (after the limit or mode changes). */
  async recomputeAll(): Promise<number> {
    const items = await this.prisma.request.findMany({
      where: { type: 'WFH', status: ACTIVE },
      select: {
        id: true,
        userId: true,
        createdAt: true,
        startDate: true,
        endDate: true,
        isHalfDay: true,
        exceedsWfhLimit: true,
      },
    });
    const byUser = new Map<string, typeof items>();
    for (const i of items) byUser.set(i.userId, [...(byUser.get(i.userId) ?? []), i]);
    let updated = 0;
    for (const list of byUser.values()) {
      updated += await this.prisma.$transaction((tx) => this.applyFlags(tx, list));
    }
    return updated;
  }

  /** Approver-card details for a WFH request (null when the limit is off). */
  async infoFor(request: {
    id: string;
    userId: string;
    createdAt: Date;
    startDate: Date;
    endDate: Date;
    isHalfDay: boolean;
  }): Promise<WfhLimitInfo | null> {
    const limit = activeWfhLimit(this.settings.getAll());
    if (limit === null) return null;
    const months = WfhLimitService.monthsOf(request);
    const from = new Date(`${months[0]}-01T00:00:00Z`);
    const lastMonth = new Date(`${months[months.length - 1]}-01T00:00:00Z`);
    const to = addDays(
      new Date(Date.UTC(lastMonth.getUTCFullYear(), lastMonth.getUTCMonth() + 1, 1)),
      -1,
    );
    const [earlier, rules] = await Promise.all([
      this.prisma.request.findMany({
        where: {
          userId: request.userId,
          type: 'WFH',
          status: ACTIVE,
          id: { not: request.id },
          createdAt: { lt: request.createdAt },
          startDate: { lte: to },
          endDate: { gte: from },
        },
        select: { startDate: true, endDate: true, isHalfDay: true },
      }),
      this.calendar.rulesFor(from, to),
    ]);
    const usage = wfhUsage(request, earlier, rules, limit);
    return { limit, exceeds: usage.some((u) => u.exceeds), months: usage };
  }

  private async applyFlags(
    tx: Db,
    items: {
      id: string;
      createdAt: Date;
      startDate: Date;
      endDate: Date;
      isHalfDay: boolean;
      exceedsWfhLimit: boolean;
    }[],
  ): Promise<number> {
    if (items.length === 0) return 0;
    const min = new Date(Math.min(...items.map((i) => i.startDate.getTime())));
    const max = new Date(Math.max(...items.map((i) => i.endDate.getTime())));
    const from = new Date(Date.UTC(min.getUTCFullYear(), min.getUTCMonth(), 1));
    const to = addDays(new Date(Date.UTC(max.getUTCFullYear(), max.getUTCMonth() + 1, 1)), -1);
    const rules = await this.calendar.rulesFor(from, to, tx);
    const flags = computeWfhFlags(items, rules, activeWfhLimit(this.settings.getAll()));
    let updated = 0;
    for (const item of items) {
      const flag = flags.get(item.id) ?? false;
      if (flag === item.exceedsWfhLimit) continue;
      await tx.request.update({ where: { id: item.id }, data: { exceedsWfhLimit: flag } });
      updated += 1;
    }
    return updated;
  }
}

/** Months touched by a request, for both its old and new dates. */
export function monthsTouched(...spans: { startDate: Date; endDate: Date }[]): string[] {
  return [...new Set(spans.flatMap((s) => WfhLimitService.monthsOf(s)))];
}
