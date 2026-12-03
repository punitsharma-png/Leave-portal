import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import type { AttendanceRecord, DayType, DurationStatus, LocationStatus } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { eachDate, isWorkingDay, parseIsoDate, todayInTimezone, toIsoDate } from '../common/dates';
import { TRACKED_USER } from '../common/tracked';
import { HolidayCalendarService } from '../holidays/holiday-calendar.service';
import { PrismaService } from '../prisma/prisma.service';
import type { AttendanceLocationPolicy } from '../settings/settings.defaults';
import { SettingsService } from '../settings/settings.service';
import {
  type CalendarAttendanceState,
  calendarAttendanceState,
  evaluateDuration,
  requiredMinutesFor,
  resolveDayType,
} from './attendance-rules';
import type { AttendanceStampDto } from './dto/attendance.dto';

export interface AttendanceRecordView {
  id: string;
  date: string;
  checkInAt: string;
  checkInLocationStatus: LocationStatus;
  checkInLat: number | null;
  checkInLng: number | null;
  checkInAccuracyM: number | null;
  checkOutAt: string | null;
  checkOutLocationStatus: LocationStatus | null;
  checkOutLat: number | null;
  checkOutLng: number | null;
  checkOutAccuracyM: number | null;
  workedMinutes: number | null;
  requiredMinutes: number | null;
  toleranceMinutes: number | null;
  varianceMinutes: number | null;
  durationStatus: DurationStatus | null;
  dayType: DayType;
}

export interface TodayAttendanceView {
  /** The server clock (ISO 8601 UTC). The client measures time from this, never from its own clock. */
  serverNow: string;
  enabled: boolean;
  date: string;
  dayType: DayType;
  consentRequired: boolean;
  locationPolicy: AttendanceLocationPolicy;
  /** What today requires of this person: halved on an approved half-day leave, 0 on an extra day. */
  requiredMinutes: number;
  wfhRequiresCheckIn: boolean;
  record: AttendanceRecordView | null;
}

export interface CalendarAttendanceDay {
  date: string;
  state: CalendarAttendanceState;
  /** ISO UTC; set for IN_PROGRESS so the tooltip can say when the person checked in */
  checkInAt: string | null;
}

export interface CalendarAttendanceView {
  month: string;
  today: string;
  /** only days that carry a mark */
  days: CalendarAttendanceDay[];
}

export interface MyAttendanceView {
  month: string;
  enabled: boolean;
  startDate: string;
  records: AttendanceRecordView[];
  summary: {
    workedMinutes: number;
    shortDays: number;
    exactDays: number;
    extraDays: number;
    absentDays: number;
  };
}

export interface TeamAttendanceRow {
  user: {
    id: string;
    empCode: string;
    name: string;
    department: string | null;
    designation: string | null;
  };
  dayType: DayType;
  status:
    | 'CHECKED_IN'
    | 'CHECKED_OUT'
    | 'ON_LEAVE'
    | 'WFH'
    | 'ABSENT'
    | 'WEEKEND'
    | 'HOLIDAY'
    | 'NOT_STARTED';
  record: AttendanceRecordView | null;
}

export interface TeamAttendanceView {
  date: string;
  enabled: boolean;
  rows: TeamAttendanceRow[];
}

const toRecordView = (r: AttendanceRecord): AttendanceRecordView => ({
  id: r.id,
  date: toIsoDate(r.date),
  checkInAt: r.checkInAt.toISOString(),
  checkInLocationStatus: r.checkInLocationStatus,
  checkInLat: r.checkInLat !== null ? Number(r.checkInLat) : null,
  checkInLng: r.checkInLng !== null ? Number(r.checkInLng) : null,
  checkInAccuracyM: r.checkInAccuracyM,
  checkOutAt: r.checkOutAt ? r.checkOutAt.toISOString() : null,
  checkOutLocationStatus: r.checkOutLocationStatus,
  checkOutLat: r.checkOutLat !== null ? Number(r.checkOutLat) : null,
  checkOutLng: r.checkOutLng !== null ? Number(r.checkOutLng) : null,
  checkOutAccuracyM: r.checkOutAccuracyM,
  workedMinutes: r.workedMinutes,
  requiredMinutes: r.requiredMinutes,
  toleranceMinutes: r.toleranceMinutes,
  varianceMinutes: r.varianceMinutes,
  durationStatus: r.durationStatus,
  dayType: r.dayType,
});

@Injectable()
export class AttendanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly calendar: HolidayCalendarService,
    private readonly audit: AuditService,
  ) {}

  async today(actor: AuthUser): Promise<TodayAttendanceView> {
    const s = this.settings.getAll();
    const now = new Date();
    const today = todayInTimezone(s.companyTimezone, now);
    const [user, record, dayInfo] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({
        where: { id: actor.id },
        select: { attendanceConsentAt: true },
      }),
      this.prisma.attendanceRecord.findUnique({
        where: { userId_date: { userId: actor.id, date: today } },
      }),
      this.dayContext(actor.id, today),
    ]);

    return {
      serverNow: now.toISOString(),
      enabled: s.attendanceEnabled,
      date: toIsoDate(today),
      dayType: dayInfo.dayType,
      consentRequired: s.attendanceLocationPolicy !== 'OFF' && user.attendanceConsentAt === null,
      locationPolicy: s.attendanceLocationPolicy,
      requiredMinutes: requiredMinutesFor({
        requiredMinutes: s.attendanceRequiredMinutes,
        dayType: record?.dayType ?? dayInfo.dayType,
        countNonWorkingDayWorkAsExtra: s.attendanceCountNonWorkingDayWorkAsExtra,
        isHalfDayLeave: dayInfo.isHalfDayLeave,
      }),
      wfhRequiresCheckIn: s.attendanceWfhRequiresCheckIn,
      record: record ? toRecordView(record) : null,
    };
  }

  async checkIn(actor: AuthUser, dto: AttendanceStampDto): Promise<AttendanceRecordView> {
    const s = this.settings.getAll();
    if (!s.attendanceEnabled) throw new ForbiddenException('Attendance tracking is disabled');

    const location = this.validateLocation(dto, s.attendanceLocationPolicy);
    // The server clock is the only clock: the day and the stamp come from the same instant.
    const now = new Date();
    const today = todayInTimezone(s.companyTimezone, now);
    const existing = await this.prisma.attendanceRecord.findUnique({
      where: { userId_date: { userId: actor.id, date: today } },
      select: { id: true },
    });
    if (existing) throw new ConflictException('You have already checked in today');

    const dayInfo = await this.dayContext(actor.id, today);

    const record = await this.prisma.$transaction(async (tx) => {
      if (dto.consent) {
        await tx.user.updateMany({
          where: { id: actor.id, attendanceConsentAt: null },
          data: { attendanceConsentAt: now },
        });
      }
      const created = await tx.attendanceRecord.create({
        data: {
          userId: actor.id,
          date: today,
          checkInAt: now,
          checkInLocationStatus: location.status,
          checkInLat: location.lat,
          checkInLng: location.lng,
          checkInAccuracyM: location.accuracyM,
          dayType: dayInfo.dayType,
        },
      });
      await this.audit.log(
        {
          actorId: actor.id,
          action: 'attendance.checked_in',
          entityType: 'AttendanceRecord',
          entityId: created.id,
          metadata: {
            date: toIsoDate(today),
            dayType: dayInfo.dayType,
            locationStatus: location.status,
          },
        },
        tx,
      );
      return created;
    });
    return toRecordView(record);
  }

  async checkOut(actor: AuthUser, dto: AttendanceStampDto): Promise<AttendanceRecordView> {
    const s = this.settings.getAll();
    if (!s.attendanceEnabled) throw new ForbiddenException('Attendance tracking is disabled');

    const location = this.validateLocation(dto, s.attendanceLocationPolicy);
    const now = new Date();
    const today = todayInTimezone(s.companyTimezone, now);
    const existing = await this.prisma.attendanceRecord.findUnique({
      where: { userId_date: { userId: actor.id, date: today } },
    });
    if (!existing) throw new BadRequestException('Check in before checking out');
    if (existing.checkOutAt) throw new ConflictException('You have already checked out today');

    const dayInfo = await this.dayContext(actor.id, today);
    const evaluation = evaluateDuration({
      checkInAt: existing.checkInAt,
      checkOutAt: now,
      requiredMinutes: s.attendanceRequiredMinutes,
      toleranceMinutes: s.attendanceToleranceMinutes,
      dayType: existing.dayType,
      countNonWorkingDayWorkAsExtra: s.attendanceCountNonWorkingDayWorkAsExtra,
      isHalfDayLeave: dayInfo.isHalfDayLeave,
    });

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.attendanceRecord.update({
        where: { id: existing.id },
        data: {
          checkOutAt: now,
          checkOutLocationStatus: location.status,
          checkOutLat: location.lat,
          checkOutLng: location.lng,
          checkOutAccuracyM: location.accuracyM,
          workedMinutes: evaluation.workedMinutes,
          requiredMinutes: evaluation.requiredMinutes,
          toleranceMinutes: evaluation.toleranceMinutes,
          varianceMinutes: evaluation.varianceMinutes,
          durationStatus: evaluation.durationStatus,
        },
      });
      await this.audit.log(
        {
          actorId: actor.id,
          action: 'attendance.checked_out',
          entityType: 'AttendanceRecord',
          entityId: row.id,
          metadata: {
            date: toIsoDate(today),
            workedMinutes: evaluation.workedMinutes,
            durationStatus: evaluation.durationStatus,
          },
        },
        tx,
      );
      return row;
    });
    return toRecordView(updated);
  }

  async mine(actor: AuthUser, monthInput?: string): Promise<MyAttendanceView> {
    const s = this.settings.getAll();
    const today = todayInTimezone(s.companyTimezone);
    const month = monthInput ?? toIsoDate(today).slice(0, 7);
    const start = parseIsoDate(`${month}-01`);
    const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));

    const [records, rules, approved] = await Promise.all([
      this.prisma.attendanceRecord.findMany({
        where: { userId: actor.id, date: { gte: start, lte: end } },
        orderBy: { date: 'desc' },
      }),
      this.calendar.rulesFor(start, end),
      this.prisma.request.findMany({
        where: {
          userId: actor.id,
          status: 'APPROVED',
          startDate: { lte: end },
          endDate: { gte: start },
        },
        select: { type: true, startDate: true, endDate: true, isHalfDay: true },
      }),
    ]);

    const recordDates = new Set(records.map((r) => toIsoDate(r.date)));
    const launch = parseIsoDate(s.attendanceStartDate);
    let absentDays = 0;

    for (const day of eachDate(start, end)) {
      if (day >= today || day < launch) continue;
      if (!isWorkingDay(day, rules)) continue;
      if (recordDates.has(toIsoDate(day))) continue;
      if (!this.absentCandidate(toIsoDate(day), approved, s.attendanceWfhRequiresCheckIn)) continue;
      absentDays += 1;
    }

    return {
      month,
      enabled: s.attendanceEnabled,
      startDate: s.attendanceStartDate,
      records: records.map(toRecordView),
      summary: {
        workedMinutes: records.reduce((sum, r) => sum + (r.workedMinutes ?? 0), 0),
        shortDays: records.filter((r) => r.durationStatus === 'SHORT').length,
        exactDays: records.filter((r) => r.durationStatus === 'EXACT').length,
        extraDays: records.filter((r) => r.durationStatus === 'EXTRA').length,
        absentDays,
      },
    };
  }

  /** An approved full-day leave, or WFH that needs no check-in, excuses a missing record. */
  private absentCandidate(
    iso: string,
    approved: { type: string; startDate: Date; endDate: Date; isHalfDay: boolean }[],
    wfhRequiresCheckIn: boolean,
  ): boolean {
    const req = approved.find((r) => toIsoDate(r.startDate) <= iso && toIsoDate(r.endDate) >= iso);
    if (req?.type === 'LEAVE' && !req.isHalfDay) return false;
    if (req?.type === 'WFH' && !wfhRequiresCheckIn) return false;
    return true;
  }

  /** The signed-in employee's own month, one mark per day, derived on read. */
  async calendarMarks(actor: AuthUser, monthInput?: string): Promise<CalendarAttendanceView> {
    const s = this.settings.getAll();
    const today = todayInTimezone(s.companyTimezone);
    const todayIso = toIsoDate(today);
    const month = monthInput ?? todayIso.slice(0, 7);
    const start = parseIsoDate(`${month}-01`);
    const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));

    const [records, rules, approved] = await Promise.all([
      this.prisma.attendanceRecord.findMany({
        where: { userId: actor.id, date: { gte: start, lte: end } },
        select: { date: true, checkInAt: true, checkOutAt: true },
      }),
      this.calendar.rulesFor(start, end),
      this.prisma.request.findMany({
        where: {
          userId: actor.id,
          status: 'APPROVED',
          startDate: { lte: end },
          endDate: { gte: start },
        },
        select: { type: true, startDate: true, endDate: true, isHalfDay: true },
      }),
    ]);

    const byDate = new Map(records.map((r) => [toIsoDate(r.date), r]));
    const launch = parseIsoDate(s.attendanceStartDate);
    const days: CalendarAttendanceDay[] = [];
    for (const day of eachDate(start, end)) {
      const date = toIsoDate(day);
      const rec = byDate.get(date);
      const state = calendarAttendanceState({
        date,
        today: todayIso,
        hasCheckIn: !!rec,
        hasCheckOut: !!rec?.checkOutAt,
        absentCandidate:
          day >= launch &&
          isWorkingDay(day, rules) &&
          this.absentCandidate(date, approved, s.attendanceWfhRequiresCheckIn),
      });
      if (state)
        days.push({
          date,
          state,
          checkInAt: state === 'IN_PROGRESS' && rec ? rec.checkInAt.toISOString() : null,
        });
    }
    return { month, today: todayIso, days };
  }

  async team(dateInput?: string): Promise<TeamAttendanceView> {
    const s = this.settings.getAll();
    const today = todayInTimezone(s.companyTimezone);
    const target = dateInput ? parseIsoDate(dateInput) : today;
    const targetIso = toIsoDate(target);

    const [users, records, requests, rules] = await Promise.all([
      this.prisma.user.findMany({
        where: TRACKED_USER,
        select: { id: true, empCode: true, name: true, department: true, designation: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.attendanceRecord.findMany({ where: { date: target } }),
      this.prisma.request.findMany({
        where: {
          status: 'APPROVED',
          startDate: { lte: target },
          endDate: { gte: target },
        },
        select: { userId: true, type: true, isHalfDay: true },
      }),
      this.calendar.rulesFor(target, target),
    ]);

    const recordByUser = new Map(records.map((r) => [r.userId, r]));
    const requestByUser = new Map(requests.map((r) => [r.userId, r]));
    const isHoliday = rules.holidays.has(targetIso);
    const isWeekend = rules.weekendDays.includes(target.getUTCDay());
    const beforeStart = targetIso < s.attendanceStartDate;

    const rows: TeamAttendanceRow[] = users.map((u) => {
      const rec = recordByUser.get(u.id);
      const req = requestByUser.get(u.id);
      const dayType = resolveDayType({
        isWeekend,
        isHoliday,
        approvedRequestType: req?.type ?? null,
        isHalfDay: req?.isHalfDay ?? false,
      });

      let status: TeamAttendanceRow['status'];
      if (rec) {
        status = rec.checkOutAt ? 'CHECKED_OUT' : 'CHECKED_IN';
      } else if (isHoliday) {
        status = 'HOLIDAY';
      } else if (isWeekend) {
        status = 'WEEKEND';
      } else if (req?.type === 'LEAVE' && !req.isHalfDay) {
        status = 'ON_LEAVE';
      } else if (req?.type === 'WFH') {
        status = 'WFH';
      } else if (beforeStart || target > today) {
        status = 'NOT_STARTED';
      } else {
        status = 'ABSENT';
      }

      return {
        user: u,
        dayType,
        status,
        record: rec ? toRecordView(rec) : null,
      };
    });

    return { date: targetIso, enabled: s.attendanceEnabled, rows };
  }

  /** Clears GPS coordinates older than `retentionDays`, preserving check-in/out timestamps. */
  async purgeOldLocations(retentionDays: number, now: Date = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - retentionDays * 86_400_000);
    const { count } = await this.prisma.attendanceRecord.updateMany({
      where: {
        createdAt: { lt: cutoff },
        OR: [{ checkInLat: { not: null } }, { checkOutLat: { not: null } }],
      },
      data: {
        checkInLat: null,
        checkInLng: null,
        checkInAccuracyM: null,
        checkOutLat: null,
        checkOutLng: null,
        checkOutAccuracyM: null,
      },
    });
    return count;
  }

  private async dayContext(
    userId: string,
    date: Date,
  ): Promise<{ dayType: DayType; isHalfDayLeave: boolean }> {
    const [rules, approved] = await Promise.all([
      this.calendar.rulesFor(date, date),
      this.prisma.request.findFirst({
        where: {
          userId,
          status: 'APPROVED',
          startDate: { lte: date },
          endDate: { gte: date },
        },
        select: { type: true, isHalfDay: true },
      }),
    ]);
    const iso = toIsoDate(date);
    const isHoliday = rules.holidays.has(iso);
    const isWeekend = rules.weekendDays.includes(date.getUTCDay());
    const dayType = resolveDayType({
      isWeekend,
      isHoliday,
      approvedRequestType: approved?.type ?? null,
      isHalfDay: approved?.isHalfDay ?? false,
    });
    return {
      dayType,
      isHalfDayLeave: approved?.type === 'LEAVE' && approved.isHalfDay,
    };
  }

  private validateLocation(
    dto: AttendanceStampDto,
    policy: AttendanceLocationPolicy,
  ): {
    status: LocationStatus;
    lat: number | null;
    lng: number | null;
    accuracyM: number | null;
  } {
    if (policy === 'OFF') {
      return { status: 'UNAVAILABLE', lat: null, lng: null, accuracyM: null };
    }
    const status: LocationStatus = dto.locationStatus ?? 'UNAVAILABLE';
    const hasCoords = status === 'OK' && typeof dto.lat === 'number' && typeof dto.lng === 'number';
    if (policy === 'REQUIRE' && !hasCoords) {
      throw new BadRequestException('Location access is required to check in or check out');
    }
    return {
      status: hasCoords ? 'OK' : status === 'OK' ? 'UNAVAILABLE' : status,
      lat: hasCoords ? (dto.lat ?? null) : null,
      lng: hasCoords ? (dto.lng ?? null) : null,
      accuracyM: hasCoords ? (dto.accuracyM ?? null) : null,
    };
  }
}
