import { Injectable } from '@nestjs/common';
import type { HalfDaySession, RequestType } from '@prisma/client';
import { eachDate, toIsoDate } from '../common/dates';
import { TRACKED_USER } from '../common/tracked';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';

export interface PresencePerson {
  id: string;
  name: string;
  empCode: string;
  department: string | null;
  designation: string | null;
  /** set for people on leave / WFH */
  leaveType?: string | null;
  isHalfDay?: boolean;
  halfDaySession?: HalfDaySession | null;
}

export interface DayPresence {
  date: string;
  status: 'WORKING' | 'WEEKEND' | 'HOLIDAY';
  holiday: string | null;
  inOffice: PresencePerson[];
  wfh: PresencePerson[];
  onLeave: PresencePerson[];
}

export interface PresenceRange {
  days: DayPresence[];
  departments: string[];
  /** tracked employees (active, role applies for leave) */
  headcount: number;
}

/**
 * Who is in office / WFH / on leave, per date, from APPROVED requests (never stored), so it works
 * for any date. Counts tracked employees only: HR/Admin staff accounts are excluded, so a person
 * with a staff account and a linked employee account is counted once. A half day of leave or WFH
 * puts the person on that list with an AM/PM tag; they are not counted as In office.
 */
@Injectable()
export class PresenceCalculator {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  async range(from: Date, to: Date): Promise<PresenceRange> {
    const weekendDays = this.settings.get('weekendDays');
    const [users, holidays, requests] = await Promise.all([
      this.prisma.user.findMany({
        where: TRACKED_USER,
        select: { id: true, name: true, empCode: true, department: true, designation: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.holiday.findMany({
        where: { date: { gte: from, lte: to } },
        select: { date: true, name: true },
      }),
      this.prisma.request.findMany({
        where: {
          status: 'APPROVED',
          startDate: { lte: to },
          endDate: { gte: from },
          user: TRACKED_USER,
        },
        select: {
          userId: true,
          type: true,
          startDate: true,
          endDate: true,
          isHalfDay: true,
          halfDaySession: true,
          leaveType: { select: { name: true } },
        },
      }),
    ]);
    const holidayByDate = new Map(holidays.map((h) => [toIsoDate(h.date), h.name]));
    const byUser = new Map(users.map((u) => [u.id, u]));
    const departments = [
      ...new Set(users.map((u) => u.department).filter((d): d is string => d !== null)),
    ].sort();

    const days = eachDate(from, to).map((date): DayPresence => {
      const iso = toIsoDate(date);
      const holiday = holidayByDate.get(iso) ?? null;
      const status: DayPresence['status'] = holiday
        ? 'HOLIDAY'
        : weekendDays.includes(date.getUTCDay())
          ? 'WEEKEND'
          : 'WORKING';
      if (status !== 'WORKING') {
        return { date: iso, status, holiday, inOffice: [], wfh: [], onLeave: [] };
      }
      const todays = requests.filter(
        (r) => toIsoDate(r.startDate) <= iso && toIsoDate(r.endDate) >= iso,
      );
      const away = new Set<string>();
      const list = (type: RequestType): PresencePerson[] =>
        todays
          .filter((r) => r.type === type)
          .flatMap((r) => {
            const u = byUser.get(r.userId);
            if (!u) return [];
            away.add(u.id);
            return [
              {
                ...u,
                leaveType: r.leaveType?.name ?? null,
                isHalfDay: r.isHalfDay,
                halfDaySession: r.halfDaySession,
              },
            ];
          })
          .sort((a, b) => a.name.localeCompare(b.name));
      const wfh = list('WFH');
      const onLeave = list('LEAVE');
      const inOffice = users.filter((u) => !away.has(u.id));
      return { date: iso, status, holiday: null, inOffice, wfh, onLeave };
    });
    return { days, departments, headcount: users.length };
  }
}
