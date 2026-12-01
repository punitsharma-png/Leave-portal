import { Injectable } from '@nestjs/common';
import type { HalfDaySession, RequestType } from '@prisma/client';
import { eachDate, parseIsoDate, todayInTimezone, toIsoDate } from '../common/dates';
import type { AuthUser } from '../auth/auth.types';
import { TRACKED_USER } from '../common/tracked';
import { canSeeOthersOn, hiddenMessage } from '../dashboard/visibility';

import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';

export interface CalendarEntry {
  requestId: string;
  user: { id: string; name: string; empCode: string; department: string | null };
  type: RequestType;
  /** leave type name (Sick / Casual / Paid ...) for LEAVE, null for WFH */
  leaveType: string | null;
  isHalfDay: boolean;
  halfDaySession: HalfDaySession | null;
  isMine: boolean;
}

export interface CalendarDay {
  date: string;
  /** 0 = Sunday ... 6 = Saturday */
  weekday: number;
  isWeekend: boolean;
  isToday: boolean;
  holiday: { id: number; name: string } | null;
  /**
   * approved leave / WFH on this working day (empty on weekends and holidays). On dates whose
   * colleagues this viewer may not see, only the viewer's own entries are included.
   */
  entries: CalendarEntry[];
  /** colleagues' entries were withheld for this date (see presence visibility) */
  othersHidden: boolean;
}

export interface CalendarMonth {
  month: string;
  today: string;
  weekendDays: number[];
  days: CalendarDay[];
  /** shown on dates whose colleagues are hidden */
  hiddenNotice: string;
}

@Injectable()
export class CalendarService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  async month(month: string, viewer: AuthUser): Promise<CalendarMonth> {
    const viewerId = viewer.id;
    const visibility = this.settings.get('employeePresenceVisibility');
    const start = parseIsoDate(`${month}-01`);
    const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
    const weekendDays = this.settings.get('weekendDays');
    const today = toIsoDate(todayInTimezone(this.settings.get('companyTimezone')));

    const [holidays, requests] = await Promise.all([
      this.prisma.holiday.findMany({
        where: { date: { gte: start, lte: end } },
        select: { id: true, date: true, name: true },
      }),
      this.prisma.request.findMany({
        where: {
          status: 'APPROVED',
          startDate: { lte: end },
          endDate: { gte: start },
          user: TRACKED_USER, // tracked employees only: no deactivated users, no staff accounts
        },
        select: {
          id: true,
          type: true,
          startDate: true,
          endDate: true,
          isHalfDay: true,
          halfDaySession: true,
          leaveType: { select: { name: true } },
          user: { select: { id: true, name: true, empCode: true, department: true } },
        },
        orderBy: [{ user: { name: 'asc' } }],
      }),
    ]);

    const holidayByDate = new Map(
      holidays.map((h) => [toIsoDate(h.date), { id: h.id, name: h.name }]),
    );

    const days = eachDate(start, end).map((date): CalendarDay => {
      const iso = toIsoDate(date);
      const weekday = date.getUTCDay();
      const isWeekend = weekendDays.includes(weekday);
      const holiday = holidayByDate.get(iso) ?? null;
      const seeOthers = canSeeOthersOn(iso, today, viewer.permissions, visibility);
      const working = !isWeekend && !holiday;
      const entries = !working
        ? []
        : requests
            .filter((r) => toIsoDate(r.startDate) <= iso && toIsoDate(r.endDate) >= iso)
            .filter((r) => seeOthers || r.user.id === viewerId)
            .map((r) => ({
              requestId: r.id,
              user: r.user,
              type: r.type,
              leaveType: r.leaveType?.name ?? null,
              isHalfDay: r.isHalfDay,
              halfDaySession: r.halfDaySession,
              isMine: r.user.id === viewerId,
            }));
      return {
        date: iso,
        weekday,
        isWeekend,
        isToday: iso === today,
        holiday,
        entries,
        othersHidden: working && !seeOthers,
      };
    });

    return { month, today, weekendDays, days, hiddenNotice: hiddenMessage(visibility) };
  }
}
