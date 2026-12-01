import { parseIsoDate, toIsoDate } from '../../common/dates';
import type { RawHolidayRow } from './holiday-file.parser';

export type ImportMode = 'add' | 'replace';
export const IMPORT_MODES: readonly ImportMode[] = ['add', 'replace'];

export type RowStatus = 'new' | 'update' | 'unchanged' | 'error';

export interface PreviewRow {
  row: number;
  rawDate: string;
  /** normalised YYYY-MM-DD, null when the date could not be read */
  date: string | null;
  name: string;
  status: RowStatus;
  errors: string[];
  warnings: string[];
  /** the current name when this date is already a holiday */
  existingName?: string;
}

export interface ImportPreview {
  year: number;
  mode: ImportMode;
  rows: PreviewRow[];
  /** existing holidays of the year that "replace" mode will delete */
  toRemove: { date: string; name: string }[];
  summary: {
    total: number;
    valid: number;
    errors: number;
    new: number;
    update: number;
    unchanged: number;
    remove: number;
  };
}

const MAX_NAME = 100;
const WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/**
 * Accepts YYYY-MM-DD (also with "/"), and DD-MM-YYYY / DD/MM/YYYY (day first, Indian convention).
 * Returns null for anything else or for impossible dates such as 31-02-2026.
 */
export function parseFlexibleDate(raw: string): string | null {
  const value = raw.trim();
  let y: string, m: string, d: string;
  let match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(value);
  if (match) {
    [, y, m, d] = match;
  } else {
    match = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(value);
    if (!match) return null;
    [, d, m, y] = match;
  }
  const iso = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  try {
    return toIsoDate(parseIsoDate(iso));
  } catch {
    return null;
  }
}

export function validateImport(input: {
  rows: RawHolidayRow[];
  year: number;
  mode: ImportMode;
  existing: { date: string; name: string }[];
  weekendDays: readonly number[];
}): ImportPreview {
  const existingByDate = new Map(input.existing.map((h) => [h.date, h.name]));
  const firstRowForDate = new Map<string, number>();

  const rows: PreviewRow[] = input.rows.map((raw) => {
    const errors: string[] = [];
    const warnings: string[] = [];
    const date = parseFlexibleDate(raw.date);
    const name = raw.name.trim();

    if (raw.date.trim() === '') errors.push('Date is missing');
    else if (!date) errors.push(`"${raw.date}" is not a valid date (use YYYY-MM-DD)`);
    if (name === '') errors.push('Name is missing');
    else if (name.length > MAX_NAME) errors.push(`Name is longer than ${MAX_NAME} characters`);

    if (date) {
      if (Number(date.slice(0, 4)) !== input.year) {
        errors.push(`Date is outside the selected year ${input.year}`);
      }
      const firstRow = firstRowForDate.get(date);
      if (firstRow !== undefined) errors.push(`Duplicate date (same as row ${firstRow})`);
      else firstRowForDate.set(date, raw.row);

      const weekday = parseIsoDate(date).getUTCDay();
      if (input.weekendDays.includes(weekday)) {
        warnings.push(`Falls on a ${WEEKDAY[weekday]} (already a weekend)`);
      }
    }

    const existingName = date ? existingByDate.get(date) : undefined;
    let status: RowStatus;
    if (errors.length > 0) status = 'error';
    else if (existingName === undefined) status = 'new';
    else status = existingName === name ? 'unchanged' : 'update';

    return {
      row: raw.row,
      rawDate: raw.date,
      date,
      name,
      status,
      errors,
      warnings,
      ...(existingName !== undefined ? { existingName } : {}),
    };
  });

  const keptDates = new Set(rows.filter((r) => r.date).map((r) => r.date));
  const toRemove =
    input.mode === 'replace' ? input.existing.filter((h) => !keptDates.has(h.date)) : [];

  const count = (s: RowStatus): number => rows.filter((r) => r.status === s).length;
  return {
    year: input.year,
    mode: input.mode,
    rows,
    toRemove,
    summary: {
      total: rows.length,
      valid: rows.length - count('error'),
      errors: count('error'),
      new: count('new'),
      update: count('update'),
      unchanged: count('unchanged'),
      remove: toRemove.length,
    },
  };
}
