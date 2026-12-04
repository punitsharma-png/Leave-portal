import { EVENT_NAMES, type EventName } from '../events/event-names';

/**
 * Single source of truth for every configurable business rule.
 * Used by the seed, by SettingsService (fallback when a row is missing) and by "Reset to defaults".
 */

/**
 * Who files a request, for routing:
 *  - LINKED_HR / LINKED_ADMIN: an employee account linked from an HR / Admin staff account
 *    (the HR or Admin person's own leave);
 *  - EMPLOYEE: everyone else (also employee accounts linked from a custom role).
 */
export const REQUESTER_GROUPS = ['EMPLOYEE', 'LINKED_HR', 'LINKED_ADMIN'] as const;
export type RequesterGroup = (typeof REQUESTER_GROUPS)[number];

/** requester group -> role names allowed to decide that group's requests */
export type ApprovalRouting = Record<RequesterGroup, string[]>;

export interface HalfDayRules {
  leave: boolean;
  wfh: boolean;
}

export type WfhLimitMode = 'WARN' | 'BLOCK' | 'OFF';
export const WFH_LIMIT_MODES: readonly WfhLimitMode[] = ['WARN', 'BLOCK', 'OFF'];

export type PresenceVisibility = 'TODAY_ONLY' | 'TODAY_AND_FUTURE';
export const PRESENCE_VISIBILITIES: readonly PresenceVisibility[] = [
  'TODAY_ONLY',
  'TODAY_AND_FUTURE',
];

/** Per event: send the in-app notification and/or the email. */
export interface ChannelSwitch {
  inApp: boolean;
  email: boolean;
  /** phone / desktop push while the app is closed (only for rows that are also in-app) */
  push: boolean;
}
export type NotificationChannels = Record<EventName, ChannelSwitch>;

/** What happens when the browser cannot give a location at check-in / check-out. */
export type AttendanceLocationPolicy = 'FLAG' | 'REQUIRE' | 'OFF';
export const ATTENDANCE_LOCATION_POLICIES: readonly AttendanceLocationPolicy[] = [
  'FLAG',
  'REQUIRE',
  'OFF',
];

export interface SettingsShape {
  weekendDays: number[];
  allowPastDates: boolean;
  enforceLeaveBalance: boolean;
  maxNegativeBalance: number;
  /** WFH days per calendar month (company time zone). null = no limit (same as mode OFF). */
  wfhMonthlyLimit: number | null;
  /** WARN: flag but allow; BLOCK: reject at submit; OFF: no check */
  wfhLimitMode: WfhLimitMode;
  allowHalfDay: HalfDayRules;
  allowEditPendingRequest: boolean;
  approvalRouting: ApprovalRouting;
  /** a sole Admin may decide their own (or their linked account's) request when nobody else can */
  allowSoleAdminSelfApproval: boolean;
  companyTimezone: string;
  /** year-end rollover: carried days are clamped to [min, max] and credited to the target type */
  carryForwardMaxDays: number;
  carryForwardMinDays: number;
  carryForwardTargetLeaveType: string;
  /** pro-rate initial yearly balance allocations when an employee joins mid-year */
  prorateNewJoinerBalances: boolean;
  /** allow employees to claim compensatory off for weekend/holiday work */
  compOffEnabled: boolean;
  /** which dates employees may see colleagues' leave/WFH for (own entries are always visible) */
  employeePresenceVisibility: PresenceVisibility;
  /** staff dashboard: pending longer than this many days goes to "Needs attention" */
  pendingAlertDays: number;
  /** staff dashboard: a day with at least this % of tracked employees away is a busy day */
  hotspotThresholdPercent: number;

  // ---- Planned leave
  /** show the Planned leave tab on the Apply page */
  plannedLeaveEnabled: boolean;
  /** approve pending plans automatically when nobody decides in time */
  plannedLeaveAutoApproveEnabled: boolean;
  /** working days (company time zone, holidays skipped) to wait before auto-approval */
  plannedLeaveAutoApproveWorkingDays: number;
  /** remind approvers when one working day is left */
  plannedLeaveReminderEnabled: boolean;
  /** longest plan, in calendar days */
  plannedLeaveMaxCalendarDays: number;
  /** false: plans must start today or later */
  plannedLeaveAllowPastDates: boolean;

  // ---- Notifications
  notificationChannels: NotificationChannels;
  /** announce approved leave / WFH to every active account (a deliberate exception to presence visibility) */
  announceToEveryone: boolean;
  /** false: announcements say only "on leave" or "WFH" */
  announceShowLeaveType: boolean;
  /** BCC recipients per announcement email */
  announcementBatchSize: number;
  /** read notifications older than this are purged */
  notificationRetentionDays: number;

  // ---- Attendance (check-in / check-out)
  /** show the check-in button, calendar marks, summary and pages */
  attendanceEnabled: boolean;
  /** YYYY-MM-DD: days before this are never marked present or absent, nor counted */
  attendanceStartDate: string;
  /** required working time per day, in minutes */
  attendanceRequiredMinutes: number;
  /** minutes around the required time that still count as "on time" for ONE day (never in monthly totals) */
  attendanceToleranceMinutes: number;
  /** an approved WFH day without a check-in is absent */
  attendanceWfhRequiresCheckIn: boolean;
  /** absent working days count as short by the required time in the monthly summary */
  attendanceCountAbsentAsShort: boolean;
  /** work on weekends, holidays or full-day leave counts as extra time */
  attendanceCountNonWorkingDayWorkAsExtra: boolean;
  attendanceLocationPolicy: AttendanceLocationPolicy;
  /** coordinates older than this many days are cleared (times are kept) */
  attendanceLocationRetentionDays: number;

  // ---- Passwords
  /** minutes a password reset link stays valid */
  passwordResetTokenMinutes: number;
  passwordMinLength: number;
  /** a new account must change its initial password at first login */
  forcePasswordChangeOnFirstLogin: boolean;
}

export type SettingKey = keyof SettingsShape;

export const DEFAULT_SETTINGS: SettingsShape = {
  weekendDays: [0, 6],
  allowPastDates: true,
  enforceLeaveBalance: true,
  maxNegativeBalance: 0,
  wfhMonthlyLimit: 2,
  wfhLimitMode: 'WARN',
  allowHalfDay: { leave: true, wfh: true },
  allowEditPendingRequest: true,
  // HR's own leave / WFH is decided by Admin only.
  approvalRouting: { EMPLOYEE: ['HR', 'ADMIN'], LINKED_HR: ['ADMIN'], LINKED_ADMIN: ['ADMIN'] },
  allowSoleAdminSelfApproval: true,
  companyTimezone: 'Asia/Kolkata',
  carryForwardMaxDays: 5,
  carryForwardMinDays: 0,
  carryForwardTargetLeaveType: 'Casual',
  prorateNewJoinerBalances: false,
  compOffEnabled: true,
  employeePresenceVisibility: 'TODAY_ONLY',
  pendingAlertDays: 2,
  hotspotThresholdPercent: 30,

  plannedLeaveEnabled: true,
  plannedLeaveAutoApproveEnabled: true,
  plannedLeaveAutoApproveWorkingDays: 2,
  plannedLeaveReminderEnabled: true,
  plannedLeaveMaxCalendarDays: 31,
  plannedLeaveAllowPastDates: false,

  notificationChannels: allChannelsOn(),
  announceToEveryone: true,
  announceShowLeaveType: false,
  announcementBatchSize: 50,
  notificationRetentionDays: 90,

  attendanceEnabled: true,
  // The feature launches on this date: nothing before it turns red.
  attendanceStartDate: '2026-12-01',
  attendanceRequiredMinutes: 480,
  attendanceToleranceMinutes: 15,
  attendanceWfhRequiresCheckIn: true,
  attendanceCountAbsentAsShort: true,
  attendanceCountNonWorkingDayWorkAsExtra: true,
  attendanceLocationPolicy: 'FLAG',
  attendanceLocationRetentionDays: 180,

  passwordResetTokenMinutes: 30,
  passwordMinLength: 8,
  forcePasswordChangeOnFirstLogin: false,
};

function allChannelsOn(): NotificationChannels {
  return Object.fromEntries(
    EVENT_NAMES.map((name) => [name, { inApp: true, email: true, push: true }]),
  ) as NotificationChannels;
}

export const SETTING_KEYS = Object.keys(DEFAULT_SETTINGS) as SettingKey[];
