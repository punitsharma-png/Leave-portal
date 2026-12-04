import { EVENT_NAMES, type EventName } from '../events/event-names';
import {
  ATTENDANCE_LOCATION_POLICIES,
  type ApprovalRouting,
  DEFAULT_SETTINGS,
  type HalfDayRules,
  type NotificationChannels,
  PRESENCE_VISIBILITIES,
  REQUESTER_GROUPS,
  type SettingKey,
  type SettingsShape,
  WFH_LIMIT_MODES,
} from './settings.defaults';

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

type Parsers = { [K in SettingKey]: (raw: unknown) => ParseResult<SettingsShape[K]> };

const ok = <T>(value: T): ParseResult<T> => ({ ok: true, value });
const fail = <T>(error: string): ParseResult<T> => ({ ok: false, error });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function boolean(label: string) {
  return (raw: unknown): ParseResult<boolean> =>
    typeof raw === 'boolean' ? ok(raw) : fail(`${label} must be true or false`);
}

function oneOf<T extends string>(label: string, values: readonly T[]) {
  return (raw: unknown): ParseResult<T> =>
    typeof raw === 'string' && (values as readonly string[]).includes(raw)
      ? ok(raw as T)
      : fail(`${label} must be one of ${values.join(', ')}`);
}

function wholeNumber(label: string, min: number, max: number) {
  return (raw: unknown): ParseResult<number> =>
    typeof raw === 'number' && Number.isInteger(raw) && raw >= min && raw <= max
      ? ok(raw)
      : fail(`${label} must be a whole number from ${min} to ${max}`);
}

function halfDays(label: string, min: number, max: number) {
  return (raw: unknown): ParseResult<number> => {
    if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < min || raw > max) {
      return fail(`${label} must be a number between ${min} and ${max}`);
    }
    if (!Number.isInteger(raw * 2)) return fail(`${label} must be in steps of 0.5 days`);
    return ok(raw);
  };
}

function roleList(raw: unknown, label: string): ParseResult<string[]> {
  if (!Array.isArray(raw) || raw.length === 0) return fail(`${label} must list at least one role`);
  const names: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string' || item.trim() === '')
      return fail(`${label} contains an invalid role`);
    const name = item.trim();
    if (!names.includes(name)) names.push(name);
  }
  return ok(names);
}

/**
 * Shape validation for each setting. Cross-entity checks (e.g. that routed roles exist)
 * happen in SettingsService because they need the database.
 */
export const SETTING_PARSERS: Parsers = {
  weekendDays: (raw) => {
    if (!Array.isArray(raw))
      return fail('Weekend days must be a list of weekdays (0 = Sunday ... 6 = Saturday)');
    const days = [...new Set(raw)];
    if (!days.every((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6)) {
      return fail('Weekend days must be whole numbers from 0 (Sunday) to 6 (Saturday)');
    }
    if (days.length > 6) return fail('At least one day of the week must be a working day');
    return ok(days.sort((a, b) => a - b));
  },

  allowPastDates: boolean('Allow past dates'),
  allowSoleAdminSelfApproval: boolean('Sole-Admin self-approval'),
  enforceLeaveBalance: boolean('Enforce leave balance'),
  allowEditPendingRequest: boolean('Allow editing pending requests'),

  maxNegativeBalance: halfDays('Max negative balance', 0, 365),

  wfhMonthlyLimit: (raw) => {
    if (raw === null) return ok(null);
    if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1 || raw > 31) {
      return fail('WFH monthly limit must be empty (no limit) or a whole number from 1 to 31');
    }
    return ok(raw);
  },

  wfhLimitMode: oneOf('WFH limit mode', WFH_LIMIT_MODES),

  carryForwardMaxDays: halfDays('Carry-forward maximum', 0, 365),
  carryForwardMinDays: halfDays('Carry-forward minimum', 0, 365),

  carryForwardTargetLeaveType: (raw) =>
    typeof raw === 'string' && raw.trim() !== ''
      ? ok(raw.trim())
      : fail('Carry-forward target must be a leave type name'),
  prorateNewJoinerBalances: boolean('Pro-rate new joiner balances'),
  compOffEnabled: boolean('Comp-off'),

  employeePresenceVisibility: oneOf('Employee presence visibility', PRESENCE_VISIBILITIES),

  pendingAlertDays: wholeNumber('Pending alert days', 0, 365),
  hotspotThresholdPercent: wholeNumber('Busy-day threshold', 1, 100),

  allowHalfDay: (raw) => {
    if (!isRecord(raw) || typeof raw.leave !== 'boolean' || typeof raw.wfh !== 'boolean') {
      return fail('Half day setting must be { "leave": true|false, "wfh": true|false }');
    }
    const value: HalfDayRules = { leave: raw.leave, wfh: raw.wfh };
    return ok(value);
  },

  approvalRouting: (raw) => {
    const shape = `Approval routing must be { ${REQUESTER_GROUPS.map((g) => `"${g}": [ROLES]`).join(', ')} }`;
    if (!isRecord(raw)) return fail(shape);
    const unknown = Object.keys(raw).filter(
      (k) => !(REQUESTER_GROUPS as readonly string[]).includes(k),
    );
    if (unknown.length > 0) return fail(`${shape}; unknown group(s): ${unknown.join(', ')}`);
    const value = {} as ApprovalRouting;
    for (const group of REQUESTER_GROUPS) {
      const parsed = roleList(raw[group], `Approvers for ${group}`);
      if (!parsed.ok) return parsed;
      value[group] = parsed.value;
    }
    return ok(value);
  },

  plannedLeaveEnabled: boolean('Planned leave'),
  plannedLeaveAutoApproveEnabled: boolean('Planned leave auto-approval'),
  plannedLeaveAutoApproveWorkingDays: wholeNumber('Auto-approval working days', 1, 30),
  plannedLeaveReminderEnabled: boolean('Auto-approval reminder'),
  plannedLeaveMaxCalendarDays: wholeNumber('Longest plan', 1, 366),
  plannedLeaveAllowPastDates: boolean('Plans in the past'),

  notificationChannels: (raw) => {
    const shape =
      'Notification channels must be { "<event>": { "inApp": true|false, "email": true|false, "push"?: true|false } }';
    if (!isRecord(raw)) return fail(shape);
    const unknown = Object.keys(raw).filter((k) => !(EVENT_NAMES as readonly string[]).includes(k));
    if (unknown.length > 0) return fail(`Unknown notification event(s): ${unknown.join(', ')}`);
    // Events missing from a stored value (e.g. added in a later release) keep their default.
    const value: NotificationChannels = structuredClone(DEFAULT_SETTINGS.notificationChannels);
    for (const name of Object.keys(raw) as EventName[]) {
      const entry = raw[name];
      if (
        !isRecord(entry) ||
        typeof entry.inApp !== 'boolean' ||
        typeof entry.email !== 'boolean' ||
        (entry.push !== undefined && typeof entry.push !== 'boolean')
      ) {
        return fail(`${shape}; "${name}" is invalid`);
      }
      // Stored before push existed: push stays on (the default).
      value[name] = {
        inApp: entry.inApp,
        email: entry.email,
        push: typeof entry.push === 'boolean' ? entry.push : true,
      };
    }
    return ok(value);
  },
  announceToEveryone: boolean('Announce to everyone'),
  announceShowLeaveType: boolean('Show leave type in announcements'),
  announcementBatchSize: wholeNumber('Announcement batch size', 1, 500),
  notificationRetentionDays: wholeNumber('Notification retention', 1, 3650),

  attendanceEnabled: boolean('Attendance'),
  attendanceStartDate: (raw) => {
    const valid =
      typeof raw === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(raw) &&
      new Date(`${raw}T00:00:00Z`).toISOString().slice(0, 10) === raw;
    return valid ? ok(raw) : fail('Attendance start date must be a real date as YYYY-MM-DD');
  },
  attendanceRequiredMinutes: wholeNumber('Required minutes per day', 30, 1440),
  attendanceToleranceMinutes: wholeNumber('Tolerance minutes', 0, 240),
  attendanceWfhRequiresCheckIn: boolean('WFH requires check-in'),
  attendanceCountAbsentAsShort: boolean('Count absent days as short'),
  attendanceCountNonWorkingDayWorkAsExtra: boolean('Count non-working-day work as extra'),
  attendanceLocationPolicy: oneOf('Location policy', ATTENDANCE_LOCATION_POLICIES),
  attendanceLocationRetentionDays: wholeNumber('Location retention', 1, 3650),

  passwordResetTokenMinutes: wholeNumber('Reset link lifetime', 5, 1440),
  // 72 is bcrypt's limit: anything longer is silently ignored by the hash.
  passwordMinLength: wholeNumber('Minimum password length', 8, 72),
  forcePasswordChangeOnFirstLogin: boolean('Force password change at first login'),

  companyTimezone: (raw) => {
    if (typeof raw !== 'string' || raw.trim() === '') return fail('Company time zone is required');
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: raw });
    } catch {
      return fail(`"${raw}" is not a valid time zone (e.g. Asia/Kolkata)`);
    }
    return ok(raw);
  },
};

export function parseSetting<K extends SettingKey>(
  key: K,
  raw: unknown,
): ParseResult<SettingsShape[K]> {
  return SETTING_PARSERS[key](raw);
}

/** Every approver role name an ApprovalRouting value mentions. */
export function rolesInRouting(routing: ApprovalRouting): Set<string> {
  return new Set(REQUESTER_GROUPS.flatMap((g) => routing[g]));
}
