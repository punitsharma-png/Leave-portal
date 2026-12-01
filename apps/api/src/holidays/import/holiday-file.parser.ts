import { parse as parseCsv } from 'csv-parse/sync';
import * as XLSX from 'xlsx';

/** One data row from an uploaded file, before validation. `row` is the 1-based line in the file. */
export interface RawHolidayRow {
  row: number;
  date: string;
  name: string;
}

export class HolidayFileError extends Error {}

export const MAX_IMPORT_ROWS = 400;
/** An .xlsx is a zip: refuse archives that would unpack to more than this ("zip bombs"). */
export const MAX_UNZIPPED_BYTES = 20 * 1024 * 1024;
const SUPPORTED = ['.csv', '.xlsx', '.xls'] as const;

export function fileKind(fileName: string): 'csv' | 'excel' {
  const lower = fileName.toLowerCase();
  if (!SUPPORTED.some((ext) => lower.endsWith(ext))) {
    throw new HolidayFileError('Upload a .csv or .xlsx file with the columns: date, name');
  }
  return lower.endsWith('.csv') ? 'csv' : 'excel';
}

export function parseHolidayFile(buffer: Buffer, fileName: string): RawHolidayRow[] {
  const rows = fileKind(fileName) === 'csv' ? readCsv(buffer) : readExcel(buffer);
  if (rows.length === 0) throw new HolidayFileError('The file has no holiday rows');
  if (rows.length > MAX_IMPORT_ROWS) {
    throw new HolidayFileError(
      `The file has more than ${MAX_IMPORT_ROWS} rows; the limit is ${MAX_IMPORT_ROWS}`,
    );
  }
  return rows;
}

/** Turns a header + data grid into rows, locating the date/name columns by header text. */
function fromGrid(grid: string[][]): RawHolidayRow[] {
  const headerIndex = grid.findIndex((cells) => cells.some((c) => c.trim() !== ''));
  if (headerIndex === -1) throw new HolidayFileError('The file is empty');
  const header = grid[headerIndex].map((h) => h.trim().toLowerCase());
  const dateCol = header.indexOf('date');
  const nameCol = header.indexOf('name');
  if (dateCol === -1 || nameCol === -1) {
    throw new HolidayFileError('The first row must contain the column headers: date, name');
  }

  const out: RawHolidayRow[] = [];
  grid.slice(headerIndex + 1).forEach((cells, i) => {
    const date = (cells[dateCol] ?? '').trim();
    const name = (cells[nameCol] ?? '').trim();
    if (date === '' && name === '') return; // blank line
    out.push({ row: headerIndex + i + 2, date, name });
  });
  return out;
}

function readCsv(buffer: Buffer): RawHolidayRow[] {
  let records: string[][];
  try {
    records = parseCsv(buffer, { bom: true, relax_column_count: true, skip_empty_lines: false });
  } catch (error) {
    throw new HolidayFileError(`Could not read the CSV file: ${(error as Error).message}`);
  }
  return fromGrid(records);
}

/**
 * Total uncompressed size declared in a zip's central directory, or null when the buffer is not
 * a zip (e.g. a legacy .xls, which is not compressed and is already bounded by the upload limit).
 */
export function declaredUnzippedSize(buffer: Buffer): number | null {
  if (buffer.length < 22 || buffer.readUInt32LE(0) !== 0x04034b50) return null;
  // End of central directory record: within the last 64 KiB + 22 bytes.
  const from = Math.max(0, buffer.length - 0xffff - 22);
  let eocd = -1;
  for (let i = buffer.length - 22; i >= from; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd === -1)
    throw new HolidayFileError('Could not read the Excel file. Is it a valid .xlsx?');
  const entries = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  let total = 0;
  for (let n = 0; n < entries; n += 1) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) {
      throw new HolidayFileError('Could not read the Excel file. Is it a valid .xlsx?');
    }
    total += buffer.readUInt32LE(offset + 24); // uncompressed size
    offset +=
      46 +
      buffer.readUInt16LE(offset + 28) + // file name
      buffer.readUInt16LE(offset + 30) + // extra field
      buffer.readUInt16LE(offset + 32); // comment
  }
  return total;
}

function readExcel(buffer: Buffer): RawHolidayRow[] {
  const unzipped = declaredUnzippedSize(buffer);
  if (unzipped !== null && unzipped > MAX_UNZIPPED_BYTES) {
    throw new HolidayFileError(
      'The Excel file is too large once unpacked. Save just the date and name columns and try again.',
    );
  }
  let workbook: XLSX.WorkBook;
  try {
    // sheetRows: never parse more rows than an import may contain (plus the header and slack).
    workbook = XLSX.read(buffer, {
      type: 'buffer',
      cellDates: false,
      dense: true,
      sheetRows: MAX_IMPORT_ROWS + 20,
    });
  } catch {
    throw new HolidayFileError('Could not read the Excel file. Is it a valid .xlsx?');
  }
  const sheetName = workbook.SheetNames[0];
  const sheet = sheetName ? workbook.Sheets[sheetName] : undefined;
  if (!sheet) throw new HolidayFileError('The Excel file has no sheets');

  const grid = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: '' });
  return fromGrid(grid.map((cells) => cells.map(excelCellToText)));
}

/** Excel stores dates as serial numbers; convert them to YYYY-MM-DD without any time zone. */
function excelCellToText(cell: unknown): string {
  if (typeof cell === 'number') {
    const parsed = XLSX.SSF.parse_date_code(cell);
    if (parsed && parsed.y > 1900) {
      const pad = (n: number): string => String(n).padStart(2, '0');
      return `${parsed.y}-${pad(parsed.m)}-${pad(parsed.d)}`;
    }
    return String(cell);
  }
  if (typeof cell === 'string') return cell;
  if (typeof cell === 'boolean') return String(cell);
  return '';
}
