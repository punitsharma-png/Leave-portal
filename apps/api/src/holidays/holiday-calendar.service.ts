import { Injectable } from '@nestjs/common';
import type { Db } from '../audit/audit.service';
import { toIsoDate, type WorkingDayRules } from '../common/dates';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';

/**
 * Builds the working-day rules (weekend setting + company holidays) for a date range.
 * Shared by holidays, requests, approvals and the calendar so they all count days the same way.
 */
@Injectable()
export class HolidayCalendarService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  async rulesFor(start: Date, end: Date, tx: Db = this.prisma): Promise<WorkingDayRules> {
    const holidays = await tx.holiday.findMany({
      where: { date: { gte: start, lte: end } },
      select: { date: true },
    });
    return {
      weekendDays: this.settings.get('weekendDays'),
      holidays: new Set(holidays.map((h) => toIsoDate(h.date))),
    };
  }
}
