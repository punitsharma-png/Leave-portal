import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Holiday } from '@prisma/client';
import * as XLSX from 'xlsx';
import { AuditService } from '../audit/audit.service';
import { parseIsoDate, todayInTimezone, toIsoDate } from '../common/dates';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import type { CreateHolidayDto, UpdateHolidayDto, UploadConfirmDto } from './dto/holiday.dto';
import {
  type HolidayChange,
  type HolidayImpact,
  HolidayImpactService,
} from './holiday-impact.service';
import { HolidayFileError, parseHolidayFile } from './import/holiday-file.parser';
import {
  type ImportMode,
  type ImportPreview,
  validateImport,
} from './import/holiday-import.validator';

export interface HolidayView {
  id: number;
  date: string;
  name: string;
  year: number;
}

export interface HolidayMutationResult {
  holiday: HolidayView | null;
  impact: HolidayImpact;
}

export interface ImportResult {
  created: number;
  updated: number;
  removed: number;
  unchanged: number;
  impact: HolidayImpact;
}

const toView = (h: Holiday): HolidayView => ({
  id: h.id,
  date: toIsoDate(h.date),
  name: h.name,
  year: h.year,
});

@Injectable()
export class HolidaysService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly impact: HolidayImpactService,
  ) {}

  currentYear(): number {
    return todayInTimezone(this.settings.get('companyTimezone')).getUTCFullYear();
  }

  async list(year: number): Promise<HolidayView[]> {
    const holidays = await this.prisma.holiday.findMany({
      where: { year },
      orderBy: { date: 'asc' },
    });
    return holidays.map(toView);
  }

  async create(dto: CreateHolidayDto, actorId: string): Promise<HolidayMutationResult> {
    const date = this.parseDate(dto.date);
    await this.assertDateFree(date);
    return this.prisma.$transaction(async (tx) => {
      const holiday = await tx.holiday.create({
        data: { date, name: dto.name, year: date.getUTCFullYear(), createdById: actorId },
      });
      await this.audit.log(
        {
          actorId,
          action: 'holiday.created',
          entityType: 'Holiday',
          entityId: holiday.id,
          metadata: { date: dto.date, name: dto.name },
        },
        tx,
      );
      const impact = await this.impact.apply(tx, [{ date, isHoliday: true }], actorId);
      return { holiday: toView(holiday), impact };
    });
  }

  async update(id: number, dto: UpdateHolidayDto, actorId: string): Promise<HolidayMutationResult> {
    const existing = await this.findOrThrow(id);
    const date = dto.date ? this.parseDate(dto.date) : existing.date;
    const dateChanged = date.getTime() !== existing.date.getTime();
    if (dateChanged) await this.assertDateFree(date, id);

    return this.prisma.$transaction(async (tx) => {
      const holiday = await tx.holiday.update({
        where: { id },
        data: {
          date,
          year: date.getUTCFullYear(),
          ...(dto.name !== undefined ? { name: dto.name } : {}),
        },
      });
      await this.audit.log(
        {
          actorId,
          action: 'holiday.updated',
          entityType: 'Holiday',
          entityId: id,
          metadata: {
            from: { date: toIsoDate(existing.date), name: existing.name },
            to: { date: toIsoDate(holiday.date), name: holiday.name },
          },
        },
        tx,
      );
      const changes: HolidayChange[] = dateChanged
        ? [
            { date: existing.date, isHoliday: false },
            { date, isHoliday: true },
          ]
        : [];
      const impact = await this.impact.apply(tx, changes, actorId);
      return { holiday: toView(holiday), impact };
    });
  }

  async remove(id: number, actorId: string): Promise<HolidayMutationResult> {
    const existing = await this.findOrThrow(id);
    return this.prisma.$transaction(async (tx) => {
      await tx.holiday.delete({ where: { id } });
      await this.audit.log(
        {
          actorId,
          action: 'holiday.deleted',
          entityType: 'Holiday',
          entityId: id,
          metadata: { date: toIsoDate(existing.date), name: existing.name },
        },
        tx,
      );
      const impact = await this.impact.apply(
        tx,
        [{ date: existing.date, isHoliday: false }],
        actorId,
      );
      return { holiday: null, impact };
    });
  }

  async previewUpload(
    file: Express.Multer.File | undefined,
    year: number,
    mode: ImportMode,
  ): Promise<ImportPreview> {
    if (!file) throw new BadRequestException('Choose a .csv or .xlsx file to upload');
    let rows;
    try {
      rows = parseHolidayFile(file.buffer, file.originalname);
    } catch (error) {
      if (error instanceof HolidayFileError) throw new BadRequestException(error.message);
      throw error;
    }
    return validateImport({
      rows,
      year,
      mode,
      existing: await this.list(year),
      weekendDays: this.settings.get('weekendDays'),
    });
  }

  /** Re-validates the rows the client confirmed (never trusts the preview) and applies them atomically. */
  async confirmUpload(dto: UploadConfirmDto, actorId: string): Promise<ImportResult> {
    const existing = await this.list(dto.year);
    const preview = validateImport({
      rows: dto.rows.map((r, i) => ({ row: i + 1, date: r.date, name: r.name })),
      year: dto.year,
      mode: dto.mode,
      existing,
      weekendDays: this.settings.get('weekendDays'),
    });
    const invalid = preview.rows.filter((r) => r.status === 'error');
    if (invalid.length > 0) {
      throw new BadRequestException({
        message: `${invalid.length} row(s) have errors; fix them and upload again`,
        details: invalid.map((r) => `Row ${r.row}: ${r.errors.join('; ')}`),
      });
    }

    const existingByDate = new Map(existing.map((h) => [h.date, h]));
    return this.prisma.$transaction(async (tx) => {
      const changes: HolidayChange[] = [];
      for (const removed of preview.toRemove) {
        const holiday = existingByDate.get(removed.date);
        if (!holiday) continue;
        await tx.holiday.delete({ where: { id: holiday.id } });
        changes.push({ date: parseIsoDate(removed.date), isHoliday: false });
      }
      for (const row of preview.rows) {
        if (!row.date || row.status === 'unchanged') continue;
        const date = parseIsoDate(row.date);
        if (row.status === 'update') {
          await tx.holiday.update({ where: { date }, data: { name: row.name } });
        } else {
          await tx.holiday.create({
            data: { date, name: row.name, year: dto.year, createdById: actorId },
          });
          changes.push({ date, isHoliday: true });
        }
      }
      const result = {
        created: preview.summary.new,
        updated: preview.summary.update,
        removed: preview.summary.remove,
        unchanged: preview.summary.unchanged,
      };
      await this.audit.log(
        {
          actorId,
          action: 'holiday.imported',
          entityType: 'Holiday',
          metadata: { year: dto.year, mode: dto.mode, ...result },
        },
        tx,
      );
      const impact = await this.impact.apply(tx, changes, actorId);
      return { ...result, impact };
    });
  }

  template(
    format: 'csv' | 'xlsx',
    year: number,
  ): { buffer: Buffer; fileName: string; contentType: string } {
    const rows = [
      ['date', 'name'],
      [`${year}-01-26`, 'Republic Day'],
      [`${year}-08-15`, 'Independence Day'],
      [`${year}-10-02`, 'Gandhi Jayanti'],
      [`${year}-12-25`, 'Christmas Day'],
    ];
    const fileName = `holiday-template-${year}.${format}`;
    if (format === 'csv') {
      return {
        buffer: Buffer.from(rows.map((r) => r.join(',')).join('\r\n') + '\r\n', 'utf8'),
        fileName,
        contentType: 'text/csv; charset=utf-8',
      };
    }
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    sheet['!cols'] = [{ wch: 12 }, { wch: 30 }];
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, 'Holidays');
    const buffer = XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    return {
      buffer,
      fileName,
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }

  private parseDate(value: string): Date {
    try {
      return parseIsoDate(value);
    } catch {
      throw new BadRequestException(`"${value}" is not a valid date`);
    }
  }

  private async findOrThrow(id: number): Promise<Holiday> {
    const holiday = await this.prisma.holiday.findUnique({ where: { id } });
    if (!holiday) throw new NotFoundException('Holiday not found');
    return holiday;
  }

  private async assertDateFree(date: Date, exceptId?: number): Promise<void> {
    const clash = await this.prisma.holiday.findUnique({ where: { date } });
    if (clash && clash.id !== exceptId) {
      throw new ConflictException(`${toIsoDate(date)} is already a holiday (${clash.name})`);
    }
  }
}
