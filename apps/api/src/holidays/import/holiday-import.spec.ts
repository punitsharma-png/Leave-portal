import * as XLSX from 'xlsx';
import { parseHolidayFile } from './holiday-file.parser';
import { parseFlexibleDate, validateImport } from './holiday-import.validator';

const csv = (text: string): Buffer => Buffer.from(text, 'utf8');

describe('parseFlexibleDate', () => {
  it.each([
    ['2026-01-26', '2026-01-26'],
    ['2026/1/5', '2026-01-05'],
    ['26-01-2026', '2026-01-26'],
    ['5/1/2026', '2026-01-05'], // day first
  ])('%s -> %s', (raw, iso) => expect(parseFlexibleDate(raw)).toBe(iso));

  it.each(['2026-02-30', '31/04/2026', 'Jan 26', '', '2026-13-01'])('rejects %p', (raw) =>
    expect(parseFlexibleDate(raw)).toBeNull(),
  );
});

describe('parseHolidayFile', () => {
  it('reads CSV with a BOM, any column order, extra columns and blank lines', () => {
    const rows = parseHolidayFile(
      csv('﻿Name,Date,Notes\r\nRepublic Day,2026-01-26,national\r\n\r\nHoli,2026-03-04,\r\n'),
      'h.csv',
    );
    expect(rows).toEqual([
      { row: 2, date: '2026-01-26', name: 'Republic Day' },
      { row: 4, date: '2026-03-04', name: 'Holi' },
    ]);
  });

  it('reads XLSX with real Excel date cells and text dates', () => {
    const sheet = XLSX.utils.aoa_to_sheet([
      ['date', 'name'],
      [new Date(Date.UTC(2026, 11, 25)), 'Christmas Day'],
      ['2026-10-02', 'Gandhi Jayanti'],
    ]);
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, 'Sheet1');
    const buffer = XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

    expect(parseHolidayFile(buffer, 'h.xlsx')).toEqual([
      { row: 2, date: '2026-12-25', name: 'Christmas Day' },
      { row: 3, date: '2026-10-02', name: 'Gandhi Jayanti' },
    ]);
  });

  it('rejects unsupported types, missing headers and empty files', () => {
    expect(() => parseHolidayFile(csv('x'), 'h.pdf')).toThrow(/\.csv or \.xlsx/);
    expect(() => parseHolidayFile(csv('day,title\n2026-01-01,x'), 'h.csv')).toThrow(/date, name/);
    expect(() => parseHolidayFile(csv('date,name\n'), 'h.csv')).toThrow(/no holiday rows/);
  });
});

describe('validateImport', () => {
  const base = {
    year: 2026,
    weekendDays: [0, 6],
    existing: [
      { date: '2026-01-26', name: 'Republic Day' },
      { date: '2026-08-15', name: 'Independence Day' },
      { date: '2026-10-02', name: 'Gandhi Jayanti' },
    ],
  };
  const rows = [
    { row: 2, date: '2026-01-26', name: 'Republic Day' }, // unchanged
    { row: 3, date: '2026-10-02', name: 'Mahatma Gandhi Jayanti' }, // update
    { row: 4, date: '2026-12-25', name: 'Christmas Day' }, // new
    { row: 5, date: '2026-02-30', name: 'Bad' }, // invalid date
    { row: 6, date: '2027-01-01', name: 'New Year' }, // other year
    { row: 7, date: '25-12-2026', name: 'Christmas again' }, // duplicate of row 4
    { row: 8, date: '2026-11-03', name: '' }, // missing name
    { row: 9, date: '2026-11-28', name: 'Saturday holiday' }, // weekend warning, still valid
  ];

  it('classifies every row and explains errors', () => {
    const preview = validateImport({ ...base, rows, mode: 'add' });
    const byRow = Object.fromEntries(preview.rows.map((r) => [r.row, r]));
    expect(byRow[2].status).toBe('unchanged');
    expect(byRow[3]).toMatchObject({ status: 'update', existingName: 'Gandhi Jayanti' });
    expect(byRow[4].status).toBe('new');
    expect(byRow[5].errors[0]).toMatch(/not a valid date/);
    expect(byRow[6].errors).toContain('Date is outside the selected year 2026');
    expect(byRow[7].errors).toContain('Duplicate date (same as row 4)');
    expect(byRow[8].errors).toContain('Name is missing');
    expect(byRow[9]).toMatchObject({
      status: 'new',
      warnings: [expect.stringMatching(/Saturday/)],
    });
    expect(preview.summary).toEqual({
      total: 8,
      valid: 4,
      errors: 4,
      new: 2,
      update: 1,
      unchanged: 1,
      remove: 0,
    });
  });

  it('lists holidays that "replace" mode will remove', () => {
    const preview = validateImport({ ...base, rows: rows.slice(0, 3), mode: 'replace' });
    expect(preview.toRemove).toEqual([{ date: '2026-08-15', name: 'Independence Day' }]);
    expect(preview.summary.remove).toBe(1);
  });
});
