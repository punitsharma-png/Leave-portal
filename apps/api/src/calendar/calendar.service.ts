import { Injectable, UnauthorizedException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type { HalfDaySession, RequestType } from '@prisma/client';
import { addDays, eachDate, parseIsoDate, todayInTimezone, toIsoDate } from '../common/dates';
import { isPermission } from '../common/permissions';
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

  async ensureIcalToken(userId: string, rotate = false): Promise<{ token: string; path: string }> {
    const existing = rotate
      ? null
      : (
          await this.prisma.user.findUnique({
            where: { id: userId },
            select: { icalToken: true },
          })
        )?.icalToken ?? null;

    const token = existing ?? randomBytes(24).toString('base64url');
    if (!existing || rotate) {
      await this.prisma.user.update({ where: { id: userId }, data: { icalToken: token } });
    }
    return { token, path: `/api/calendar/ical?token=${encodeURIComponent(token)}` };
  }

  async icalFeed(token: string): Promise<string> {
    const user = await this.prisma.user.findUnique({
      where: { icalToken: token },
      select: {
        id: true,
        isActive: true,
        role: { select: { permissions: true } },
      },
    });
    if (!user || !user.isActive) throw new UnauthorizedException('Invalid or revoked calendar link');

    const permissions = user.role.permissions.filter(isPermission);
    const visibility = this.settings.get('employeePresenceVisibility');
    const todayDate = todayInTimezone(this.settings.get('companyTimezone'));
    const today = toIsoDate(todayDate);
    const from = new Date(Date.UTC(todayDate.getUTCFullYear() - 1, 0, 1));
    const to = new Date(Date.UTC(todayDate.getUTCFullYear() + 1, 11, 31));

    const [holidays, requests] = await Promise.all([
      this.prisma.holiday.findMany({
        where: { date: { gte: from, lte: to } },
        orderBy: { date: 'asc' },
      }),
      this.prisma.request.findMany({
        where: {
          status: 'APPROVED',
          startDate: { lte: to },
          endDate: { gte: from },
          user: TRACKED_USER,
        },
        select: {
          id: true,
          type: true,
          startDate: true,
          endDate: true,
          isHalfDay: true,
          halfDaySession: true,
          leaveType: { select: { name: true } },
          user: { select: { id: true, name: true } },
        },
      }),
    ]);

    const fmtCompact = (d: Date): string => toIsoDate(d).replace(/-/g, '');
    const escapeText = (s: string): string =>
      s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');

    const lines: string[] = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Leave & WFH Portal//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'X-WR-CALNAME:Leave & WFH Portal',
    ];

    for (const h of holidays) {
      const start = fmtCompact(h.date);
      const end = fmtCompact(addDays(h.date, 1));
      lines.push(
        'BEGIN:VEVENT',
        `UID:holiday-${h.id}@leave-portal`,
        `DTSTART;VALUE=DATE:${start}`,
        `DTEND;VALUE=DATE:${end}`,
        `SUMMARY:${escapeText(`Holiday: ${h.name}`)}`,
        'END:VEVENT',
      );
    }

    for (const r of requests) {
      const startIso = toIsoDate(r.startDate);
      const isMine = r.user.id === user.id;
      if (!isMine && !canSeeOthersOn(startIso, today, permissions, visibility)) continue;

      const kindLabel =
        r.type === 'WFH' ? 'WFH' : `${r.leaveType?.name ?? 'Leave'} Leave`;
      const half = r.isHalfDay
        ? ` (${r.halfDaySession === 'FIRST_HALF' ? 'AM' : 'PM'})`
        : '';
      lines.push(
        'BEGIN:VEVENT',
        `UID:req-${r.id}@leave-portal`,
        `DTSTART;VALUE=DATE:${fmtCompact(r.startDate)}`,
        `DTEND;VALUE=DATE:${fmtCompact(addDays(r.endDate, 1))}`,
        `SUMMARY:${escapeText(`${r.user.name} - ${kindLabel}${half}`)}`,
        'END:VEVENT',
      );
    }

    lines.push('END:VCALENDAR');
    return `${lines.join('\r\n')}\r\n`;
  }
}
