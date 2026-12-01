import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { addDays, eachDate, isWorkingDay, todayInTimezone, toIsoDate } from '../common/dates';
import { HolidayCalendarService } from '../holidays/holiday-calendar.service';
import { PrismaService } from '../prisma/prisma.service';
import { storedDaysByYear } from '../requests/request-days';
import { activeWfhLimit } from '../requests/wfh-limit';
import { SettingsService } from '../settings/settings.service';
import { type DayPresence, PresenceCalculator } from './presence.calculator';
import { canSeeOthersOn, hiddenMessage } from './visibility';

export type { PresencePerson } from './presence.calculator';

export interface BalanceSummary {
  leaveTypeId: number;
  name: string;
  isPaid: boolean;
  /** yearly allocation (this year's row, or the type's default before the row exists) */
  allocated: number;
  carriedForward: number;
  used: number;
  pending: number;
  remaining: number;
}

export interface DashboardSummary {
  today: string;
  year: number;
  month: string;
  /** leave types with a balance (Sick, Casual) */
  balances: BalanceSummary[];
  /** paid leave with a balance, all types together (e.g. Sick 10 + Casual 10 = 20) */
  paid: { total: number; used: number; pending: number; remaining: number };
  /** kept for older clients: same as paid.remaining */
  totalRemaining: number;
  /** leave types without a balance (Unpaid): approved days this year, by type */
  unpaidTaken: { leaveTypeId: number; name: string; days: number }[];
  /** approved WFH working days in the current month (half day = 0.5) */
  wfhThisMonth: number;
  /** pending WFH working days in the current month */
  wfhPendingThisMonth: number;
  /** null when the WFH check is off */
  wfhMonthlyLimit: number | null;
  wfhLimitMode: 'WARN' | 'BLOCK' | 'OFF';
  /** approved + pending WFH this month has reached the limit: the next request will be flagged */
  wfhAtLimit: boolean;
}

export interface Presence extends DayPresence {
  departments: string[];
  /** the date asked for, when it was not visible to this viewer and today was used instead */
  requestedDate: string | null;
  fellBack: boolean;
  /** why it fell back */
  notice: string | null;
  headcount: number;
}

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly calendar: HolidayCalendarService,
    private readonly presenceCalc: PresenceCalculator,
  ) {}

  today(): Date {
    return todayInTimezone(this.settings.get('companyTimezone'));
  }

  async summary(user: AuthUser): Promise<DashboardSummary> {
    const today = this.today();
    const year = today.getUTCFullYear();
    const yearStart = new Date(Date.UTC(year, 0, 1));
    const yearEnd = new Date(Date.UTC(year, 11, 31));
    const monthStart = new Date(Date.UTC(year, today.getUTCMonth(), 1));
    const monthEnd = addDays(new Date(Date.UTC(year, today.getUTCMonth() + 1, 1)), -1);

    const [types, balances, wfh, noBalanceLeave, monthRules] = await Promise.all([
      this.prisma.leaveType.findMany({ where: { isActive: true }, orderBy: { id: 'asc' } }),
      this.prisma.leaveBalance.findMany({ where: { userId: user.id, year } }),
      this.prisma.request.findMany({
        where: {
          userId: user.id,
          type: 'WFH',
          status: { in: ['APPROVED', 'PENDING'] },
          startDate: { lte: monthEnd },
          endDate: { gte: monthStart },
        },
        select: { status: true, startDate: true, endDate: true, isHalfDay: true },
      }),
      this.prisma.request.findMany({
        where: {
          userId: user.id,
          type: 'LEAVE',
          status: 'APPROVED',
          leaveType: { hasBalance: false },
          startDate: { lte: yearEnd },
          endDate: { gte: yearStart },
        },
        select: {
          leaveTypeId: true,
          startDate: true,
          endDate: true,
          isHalfDay: true,
          totalDays: true,
        },
      }),
      this.calendar.rulesFor(monthStart, monthEnd),
    ]);

    const tracked = user.permissions.includes('leave.apply');
    const rows: BalanceSummary[] = tracked
      ? types
          .filter((t) => t.hasBalance)
          .map((t) => {
            const b = balances.find((x) => x.leaveTypeId === t.id);
            const allocated = b ? Number(b.allocated) : Number(t.defaultDays);
            const carriedForward = b ? Number(b.carriedForward) : 0;
            const used = b ? Number(b.used) : 0;
            const pending = b ? Number(b.pending) : 0;
            return {
              leaveTypeId: t.id,
              name: t.name,
              isPaid: t.isPaid,
              allocated,
              carriedForward,
              used,
              pending,
              remaining: allocated + carriedForward - used - pending,
            };
          })
      : [];
    const paidRows = rows.filter((r) => r.isPaid);
    const total = (k: 'allocated' | 'carriedForward' | 'used' | 'pending' | 'remaining') =>
      paidRows.reduce((t, r) => t + r[k], 0);

    // Unpaid taken this year (split at the year boundary like balances are)
    const unpaidRules = await this.calendar.rulesFor(
      new Date(Math.min(yearStart.getTime(), ...noBalanceLeave.map((r) => r.startDate.getTime()))),
      new Date(Math.max(yearEnd.getTime(), ...noBalanceLeave.map((r) => r.endDate.getTime()))),
    );
    const unpaidTaken = types
      .filter((t) => !t.hasBalance)
      .map((t) => ({
        leaveTypeId: t.id,
        name: t.name,
        days: noBalanceLeave
          .filter((r) => r.leaveTypeId === t.id)
          .reduce(
            (sum, r) =>
              sum +
              (storedDaysByYear({ ...r, totalDays: Number(r.totalDays) }, unpaidRules).get(year) ??
                0),
            0,
          ),
      }));

    const wfhDays = (status: 'APPROVED' | 'PENDING'): number =>
      wfh
        .filter((r) => r.status === status)
        .reduce((sum, r) => {
          const from = r.startDate < monthStart ? monthStart : r.startDate;
          const to = r.endDate > monthEnd ? monthEnd : r.endDate;
          const n = eachDate(from, to).filter((d) => isWorkingDay(d, monthRules)).length;
          return sum + n * (r.isHalfDay ? 0.5 : 1);
        }, 0);
    const approvedWfh = wfhDays('APPROVED');
    const pendingWfh = wfhDays('PENDING');
    const limit = activeWfhLimit(this.settings.getAll());
    const paidRemaining = total('remaining');

    return {
      today: toIsoDate(today),
      year,
      month: toIsoDate(monthStart).slice(0, 7),
      balances: rows,
      paid: {
        total: total('allocated') + total('carriedForward'),
        used: total('used'),
        pending: total('pending'),
        remaining: paidRemaining,
      },
      totalRemaining: paidRemaining,
      unpaidTaken,
      wfhThisMonth: approvedWfh,
      wfhPendingThisMonth: pendingWfh,
      wfhMonthlyLimit: limit,
      wfhLimitMode: this.settings.get('wfhLimitMode'),
      wfhAtLimit: limit !== null && approvedWfh + pendingWfh >= limit,
    };
  }

  /**
   * Presence for a date, by the visibility rules: a date whose colleagues the viewer may not see
   * falls back to today (the response says so), so other people's names never leak.
   */
  async presence(date: Date, viewer: AuthUser): Promise<Presence> {
    const today = this.today();
    const todayIso = toIsoDate(today);
    const setting = this.settings.get('employeePresenceVisibility');
    const asked = toIsoDate(date);
    const visible = canSeeOthersOn(asked, todayIso, viewer.permissions, setting);
    const effective = visible ? date : today;
    const { days, departments, headcount } = await this.presenceCalc.range(effective, effective);
    const day = days[0] as DayPresence;
    return {
      ...day,
      departments,
      headcount,
      requestedDate: visible ? null : asked,
      fellBack: !visible,
      notice: visible ? null : hiddenMessage(setting),
    };
  }
}
