import { formatInTimeZone } from 'date-fns-tz';

/**
 * Everything the screen shows about WHEN something happened is shown in the company time zone
 * (the `companyTimezone` setting, IST by default), and "now" comes from the SERVER clock, never
 * from this computer. The browser's own zone and clock are not used for attendance at all, so
 * changing the computer's date or zone cannot change what is shown.
 */

export const DEFAULT_TIME_ZONE = 'Asia/Kolkata';

// ---------------------------------------------------------------------------- the time zone

let companyZone = DEFAULT_TIME_ZONE;

const isValidZone = (zone: string): boolean => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
};

/** Called when the settings load. An unknown zone name keeps the current (or default) zone. */
export function setCompanyTimeZone(zone: string | null | undefined): void {
  const next = zone?.trim();
  if (next && isValidZone(next)) companyZone = next;
}

export const getCompanyTimeZone = (): string => companyZone;

// ---------------------------------------------------------------------- the server's clock

interface ClockAnchor {
  /** The server's time (ms since the epoch) at the moment of the anchor. */
  serverMs: number;
  /** performance.now() at that moment: a monotonic timer that the system date cannot move. */
  perfMs: number;
  at: number;
}

const perfNow = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

let anchor: ClockAnchor = { serverMs: Date.now(), perfMs: perfNow(), at: perfNow() };
/** Until the first answer from the server there is nothing better than this computer's clock. */
let calibrated = false;

/** A header or a field says "the server's time was `serverMs` when the answer arrived". */
export function syncServerClock(serverMs: number, receivedAtPerfMs: number = perfNow()): void {
  if (!Number.isFinite(serverMs)) return;
  anchor = { serverMs, perfMs: receivedAtPerfMs, at: receivedAtPerfMs };
  calibrated = true;
}

/** The HTTP Date header has one-second resolution, so a precise `serverNow` is kept for a while. */
const HEADER_SYNC_AFTER_MS = 30_000;

export function syncServerClockFromHeader(
  dateHeader: unknown,
  receivedAtPerfMs: number = perfNow(),
): void {
  if (typeof dateHeader !== 'string') return;
  const ms = Date.parse(dateHeader);
  if (Number.isNaN(ms)) return;
  if (calibrated && receivedAtPerfMs - anchor.at < HEADER_SYNC_AFTER_MS) return;
  // The header was truncated to the second: on average half a second is missing.
  syncServerClock(ms + 500, receivedAtPerfMs);
}

/** Milliseconds since the epoch according to the server, kept ticking by the monotonic timer. */
export const serverNowMs = (): number => anchor.serverMs + (perfNow() - anchor.perfMs);

export const serverNow = (): Date => new Date(serverNowMs());

/** Test hook: forget every calibration. */
export function resetTimeForTests(): void {
  companyZone = DEFAULT_TIME_ZONE;
  anchor = { serverMs: Date.now(), perfMs: perfNow(), at: perfNow() };
  calibrated = false;
}

// -------------------------------------------------------------------------- formatting

type Instant = string | number | Date;

function show(value: Instant, pattern: string, zone: string): string {
  return formatInTimeZone(typeof value === 'string' ? new Date(value) : value, zone, pattern);
}

/** "10:30 AM" */
export const formatTime = (value: Instant, zone: string = companyZone): string =>
  show(value, 'h:mm a', zone);

/** "2 Dec 2026" */
export const formatDate = (value: Instant, zone: string = companyZone): string =>
  show(value, 'd MMM yyyy', zone);

/** "2 Dec 2026, 10:30 AM" */
export const formatDateTime = (value: Instant, zone: string = companyZone): string =>
  show(value, 'd MMM yyyy, h:mm a', zone);

/** The company calendar day ("2026-12-02") of an instant; with no argument, the server's today. */
export const companyDay = (value: Instant = serverNow(), zone: string = companyZone): string =>
  show(value, 'yyyy-MM-dd', zone);

/** The company month ("2026-12") of an instant; with no argument, the server's current month. */
export const companyMonth = (value: Instant = serverNow(), zone: string = companyZone): string =>
  show(value, 'yyyy-MM', zone);

/** The company year (2026) of an instant; with no argument, the server's current year. */
export const companyYear = (value: Instant = serverNow(), zone: string = companyZone): number =>
  Number(show(value, 'yyyy', zone));

/** "8h 05m" for a number of minutes. */
export function formatMinutes(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  return `${Math.floor(total / 60)}h ${String(total % 60).padStart(2, '0')}m`;
}
