import { BadRequestException, Injectable } from '@nestjs/common';
import * as XLSX from 'xlsx';
import { todayInTimezone, toIsoDate } from '../common/dates';
import { TRACKED_USER } from '../common/tracked';
import { HolidayCalendarService } from '../holidays/holiday-calendar.service';
import { PrismaService } from '../prisma/prisma.service';
import { storedDaysByYear } from '../requests/request-days';
import { SettingsService } from '../settings/settings.service';
import type { AttendanceReportQueryDto, LeaveReportQueryDto } from './dto/reports.dto';

export interface ExportedFile {
  buffer: Buffer;
  fileName: string;
  contentType: string;
}

function csvCell(value: string | number): string {
  const s = String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function serializeTable(
  headers: string[],
  rows: (string | number)[][],
  format: 'csv' | 'xlsx',
  baseName: string,
  sheetName: string,
): ExportedFile {
  if (format === 'csv') {
    const lines = [headers, ...rows].map((row) => row.map(csvCell).join(','));
    return {
      buffer: Buffer.from(`${lines.join('\r\n')}\r\n`, 'utf8'),
      fileName: `${baseName}.csv`,
      contentType: 'text/csv; charset=utf-8',
    };
  }
  const sheet = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, sheetName);
  const buffer = XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  return {
    buffer,
    fileName: `${baseName}.xlsx`,
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  };
}

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly calendar: HolidayCalendarService,
  ) {}

  async leaveSummary(query: LeaveReportQueryDto): Promise<ExportedFile> {
    const today = todayInTimezone(this.settings.get('companyTimezone'));
    const currentYear = today.getUTCFullYear();
    const fromMonth = query.from ?? `${currentYear}-01`;
    const toMonth = query.to ?? `${currentYear}-12`;
    if (toMonth < fromMonth) throw new BadRequestException('"to" month must be on or after "from"');

    const start = new Date(Date.UTC(Number(fromMonth.slice(0, 4)), Number(fromMonth.slice(5, 7)) - 1, 1));
    const end = new Date(Date.UTC(Number(toMonth.slice(0, 4)), Number(toMonth.slice(5, 7)), 0));

    const [users, types, requests, balances, rules] = await Promise.all([
      this.prisma.user.findMany({
        where: {
          ...TRACKED_USER,
          ...(query.department ? { department: query.department } : {}),
        },
        select: { id: true, empCode: true, name: true, email: true, department: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.leaveType.findMany({ where: { isActive: true }, orderBy: { id: 'asc' } }),
      this.prisma.request.findMany({
        where: {
          status: 'APPROVED',
          startDate: { lte: end },
          endDate: { gte: start },
          user: {
            ...TRACKED_USER,
            ...(query.department ? { department: query.department } : {}),
          },
        },
        select: {
          userId: true,
          type: true,
          leaveTypeId: true,
          startDate: true,
          endDate: true,
          isHalfDay: true,
          totalDays: true,
        },
      }),
      this.prisma.leaveBalance.findMany({
        where: { year: end.getUTCFullYear() },
        select: { userId: true, leaveTypeId: true, allocated: true, carriedForward: true, used: true, pending: true },
      }),
      this.calendar.rulesFor(start, end),
    ]);

    const leaveTypeNames = types.map((t) => t.name);
    const headers = [
      'Employee ID',
      'Name',
      'Email',
      'Department',
      ...leaveTypeNames.map((n) => `${n} (days)`),
      'WFH (days)',
      'Paid Remaining',
    ];

    const rows = users.map((u) => {
      const userRequests = requests.filter((r) => r.userId === u.id);
      const byType = new Map<number, number>();
      let wfhDays = 0;

      for (const req of userRequests) {
        const fromClamped = req.startDate < start ? start : req.startDate;
        const toClamped = req.endDate > end ? end : req.endDate;
        const perYear = storedDaysByYear(
          { startDate: fromClamped, endDate: toClamped, isHalfDay: req.isHalfDay, totalDays: Number(req.totalDays) },
          rules,
        );
        let days = 0;
        for (const v of perYear.values()) days += v;
        if (req.type === 'WFH') {
          wfhDays += days;
        } else if (req.leaveTypeId !== null) {
          byType.set(req.leaveTypeId, (byType.get(req.leaveTypeId) ?? 0) + days);
        }
      }

      const paidRemaining = types
        .filter((t) => t.hasBalance && t.isPaid)
        .reduce((sum, t) => {
          const b = balances.find((x) => x.userId === u.id && x.leaveTypeId === t.id);
          const rem = b
            ? Number(b.allocated) + Number(b.carriedForward) - Number(b.used) - Number(b.pending)
            : Number(t.defaultDays);
          return sum + rem;
        }, 0);

      return [
        u.empCode,
        u.name,
        u.email,
        u.department ?? '',
        ...types.map((t) => byType.get(t.id) ?? 0),
        wfhDays,
        paidRemaining,
      ];
    });

    return serializeTable(
      headers,
      rows,
      query.format ?? 'csv',
      `leave-report-${fromMonth}-to-${toMonth}`,
      'Leave Summary',
    );
  }

  async attendanceSummary(query: AttendanceReportQueryDto): Promise<ExportedFile> {
    const today = todayInTimezone(this.settings.get('companyTimezone'));
    const month = query.month ?? toIsoDate(today).slice(0, 7);
    const start = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1));
    const end = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0));

    const [users, records] = await Promise.all([
      this.prisma.user.findMany({
        where: {
          ...TRACKED_USER,
          ...(query.department ? { department: query.department } : {}),
        },
        select: { id: true, empCode: true, name: true, email: true, department: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.attendanceRecord.findMany({
        where: { date: { gte: start, lte: end } },
      }),
    ]);

    const headers = [
      'Employee ID',
      'Name',
      'Email',
      'Department',
      'Days Checked In',
      'Total Worked Hours',
      'Exact Days',
      'Short Days',
      'Extra Days',
    ];

    const rows = users.map((u) => {
      const mine = records.filter((r) => r.userId === u.id);
      const totalMinutes = mine.reduce((sum, r) => sum + (r.workedMinutes ?? 0), 0);
      return [
        u.empCode,
        u.name,
        u.email,
        u.department ?? '',
        mine.length,
        Number((totalMinutes / 60).toFixed(2)),
        mine.filter((r) => r.durationStatus === 'EXACT').length,
        mine.filter((r) => r.durationStatus === 'SHORT').length,
        mine.filter((r) => r.durationStatus === 'EXTRA').length,
      ];
    });

    return serializeTable(
      headers,
      rows,
      query.format ?? 'csv',
      `attendance-report-${month}`,
      'Attendance Summary',
    );
  }
}
