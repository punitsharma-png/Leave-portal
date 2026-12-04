/** API response types. Mirrors apps/api (keep in sync when the API changes). */

export const PERMISSIONS = [
  'dashboard.view',
  'dashboard.insights',
  'presence.view_history',
  'leave.apply',
  'request.view_own',
  'approvals.manage',
  'holidays.manage',
  'users.manage',
  'roles.manage',
  'settings.manage',
  'attendance.mark',
  'attendance.view_all',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export interface AuthUser {
  id: string;
  empCode: string;
  name: string;
  email: string;
  department: string | null;
  designation: string | null;
  role: { id: number; name: string; isSystem: boolean };
  permissions: Permission[];
  mustChangePassword?: boolean;
}

export interface ApiErrorBody {
  statusCode: number;
  error: string;
  message: string;
  details?: string[];
}

export type RequestType = 'LEAVE' | 'WFH';
export type RequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
export type HalfDaySession = 'FIRST_HALF' | 'SECOND_HALF';

/**
 * Requester groups for approval routing: an employee account linked from an HR / Admin staff
 * account is LINKED_HR / LINKED_ADMIN; everyone else is EMPLOYEE.
 */
export const REQUESTER_GROUPS = ['EMPLOYEE', 'LINKED_HR', 'LINKED_ADMIN'] as const;
export type RequesterGroup = (typeof REQUESTER_GROUPS)[number];
/** requester group -> approver role names */
export type ApprovalRouting = Record<RequesterGroup, string[]>;

export type WfhLimitMode = 'WARN' | 'BLOCK' | 'OFF';
export type PresenceVisibility = 'TODAY_ONLY' | 'TODAY_AND_FUTURE';

export interface Settings {
  weekendDays: number[];
  allowPastDates: boolean;
  enforceLeaveBalance: boolean;
  maxNegativeBalance: number;
  wfhMonthlyLimit: number | null;
  wfhLimitMode: WfhLimitMode;
  allowHalfDay: { leave: boolean; wfh: boolean };
  allowEditPendingRequest: boolean;
  approvalRouting: ApprovalRouting;
  allowSoleAdminSelfApproval: boolean;
  companyTimezone: string;
  carryForwardMaxDays: number;
  carryForwardMinDays: number;
  carryForwardTargetLeaveType: string;
  prorateNewJoinerBalances: boolean;
  compOffEnabled: boolean;
  employeePresenceVisibility: PresenceVisibility;
  pendingAlertDays: number;
  hotspotThresholdPercent: number;
  plannedLeaveEnabled: boolean;
  plannedLeaveAutoApproveEnabled: boolean;
  plannedLeaveAutoApproveWorkingDays: number;
  plannedLeaveReminderEnabled: boolean;
  plannedLeaveMaxCalendarDays: number;
  plannedLeaveAllowPastDates: boolean;
  notificationChannels: Record<string, { inApp: boolean; email: boolean; push: boolean }>;
  announceToEveryone: boolean;
  announceShowLeaveType: boolean;
  announcementBatchSize: number;
  notificationRetentionDays: number;
  attendanceEnabled: boolean;
  attendanceStartDate: string;
  attendanceRequiredMinutes: number;
  attendanceToleranceMinutes: number;
  attendanceWfhRequiresCheckIn: boolean;
  attendanceCountAbsentAsShort: boolean;
  attendanceCountNonWorkingDayWorkAsExtra: boolean;
  attendanceLocationPolicy: 'FLAG' | 'REQUIRE' | 'OFF';
  attendanceLocationRetentionDays: number;
  passwordResetTokenMinutes: number;
  passwordMinLength: number;
  forcePasswordChangeOnFirstLogin: boolean;
}
export type SettingKey = keyof Settings;

export interface LeaveType {
  id: number;
  name: string;
  defaultDays: number;
  /** false: no quota and no balance (Unpaid) */
  hasBalance: boolean;
  isPaid: boolean;
  carryForward: boolean;
  isActive: boolean;
}

export interface Holiday {
  id: number;
  date: string;
  name: string;
  year: number;
}

export interface CalendarEntry {
  requestId: string;
  user: { id: string; name: string; empCode: string; department: string | null };
  type: RequestType;
  leaveType: string | null;
  isHalfDay: boolean;
  halfDaySession: HalfDaySession | null;
  isMine: boolean;
}

export interface CalendarDay {
  date: string;
  weekday: number;
  isWeekend: boolean;
  isToday: boolean;
  holiday: { id: number; name: string } | null;
  entries: CalendarEntry[];
  /** colleagues' entries were withheld on this date (presence visibility) */
  othersHidden: boolean;
}

export type AttendanceMark = 'COMPLETE' | 'IN_PROGRESS' | 'MISSING_CHECKOUT' | 'ABSENT';

export interface AttendanceCalendarDay {
  date: string;
  state: AttendanceMark;
  /** ISO UTC; only for IN_PROGRESS */
  checkInAt: string | null;
}

export interface AttendanceCalendar {
  month: string;
  today: string;
  days: AttendanceCalendarDay[];
}

export interface CalendarMonth {
  month: string;
  today: string;
  weekendDays: number[];
  days: CalendarDay[];
  /** shown on dates whose colleagues are hidden from this viewer */
  hiddenNotice: string;
}

export interface RequestView {
  id: string;
  type: RequestType;
  leaveType: { id: number; name: string; isPaid: boolean; hasBalance: boolean } | null;
  startDate: string;
  endDate: string;
  isHalfDay: boolean;
  halfDaySession: HalfDaySession | null;
  totalDays: number;
  reason: string | null;
  status: RequestStatus;
  overBalance: boolean;
  exceedsWfhLimit: boolean;
  createdAt: string;
  updatedAt: string;
  user: {
    id: string;
    empCode: string;
    name: string;
    department: string | null;
    designation: string | null;
    role: string;
  };
  onBehalfBy: { id: string; name: string } | null;
  decision: {
    status: RequestStatus;
    comments: string | null;
    actedAt: string;
    /** null for an automatic decision (planned leave auto-approval) */
    approver: { id: string; name: string } | null;
    isAutomatic: boolean;
  } | null;
}

export interface MyRequestView extends RequestView {
  canEdit: boolean;
  canCancel: boolean;
}

export type IssueCode =
  | 'INVALID_RANGE'
  | 'RANGE_TOO_LONG'
  | 'LEAVE_TYPE_REQUIRED'
  | 'LEAVE_TYPE_INACTIVE'
  | 'LEAVE_TYPE_NOT_ALLOWED'
  | 'HALF_DAY_RANGE'
  | 'HALF_DAY_SESSION'
  | 'HALF_DAY_DISABLED'
  | 'NO_WORKING_DAYS'
  | 'PAST_DATE'
  | 'OVERLAP'
  | 'INSUFFICIENT_BALANCE'
  | 'NEGATIVE_BALANCE'
  | 'WFH_LIMIT';

export interface Issue {
  code: IssueCode;
  severity: 'error' | 'warning' | 'info';
  message: string;
  overridable: boolean;
}

export interface WfhMonthUsage {
  month: string;
  taken: number;
  takenDates: { date: string; isHalfDay: boolean }[];
  requested: number;
  total: number;
  limit: number;
  exceeds: boolean;
}

export interface RequestPreview {
  totalDays: number;
  byYear: { year: number; days: number }[];
  isPast: boolean;
  leaveType: { id: number; name: string; hasBalance: boolean; isPaid: boolean } | null;
  balance: {
    year: number;
    allocated: number;
    remaining: number;
    requested: number;
    after: number;
  }[];
  overBalance: boolean;
  wfhLimit: WfhMonthUsage[];
  exceedsWfhLimit: boolean;
  issues: Issue[];
  canSubmit: boolean;
  canOverride: boolean;
}

export interface SubmitResponse {
  request: RequestView;
  issues: Issue[];
}

export interface ApprovalItem extends RequestView {
  kind: 'REQUEST';
  balance: { year: number; remaining: number }[] | null;
  teamAway: {
    people: { name: string; type: RequestType; isHalfDay: boolean }[];
    onLeave: number;
    departmentSize: number;
    warning: boolean;
  };
  selfApproval: boolean;
  /** WFH: the employee's WFH in each month vs the limit (null for leave / limit off) */
  wfhLimit: { limit: number; exceeds: boolean; months: WfhMonthUsage[] } | null;
}

export interface AffectedRequest {
  requestId: string;
  employee: { id: string; name: string; empCode: string };
  type: RequestType;
  startDate: string;
  endDate: string;
}

export interface HolidayImpact {
  recalculated: (AffectedRequest & { fromDays: number; toDays: number })[];
  approvedUnchanged: AffectedRequest[];
}

export interface HolidayMutationResult {
  holiday: Holiday | null;
  impact: HolidayImpact;
}

export interface ImportPreviewRow {
  row: number;
  rawDate: string;
  date: string | null;
  name: string;
  status: 'new' | 'update' | 'unchanged' | 'error';
  errors: string[];
  warnings: string[];
  existingName?: string;
}

export interface ImportPreview {
  year: number;
  mode: 'add' | 'replace';
  rows: ImportPreviewRow[];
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

export interface ImportResult {
  created: number;
  updated: number;
  removed: number;
  unchanged: number;
  impact: HolidayImpact;
}

export interface UserView {
  id: string;
  empCode: string;
  name: string;
  email: string;
  mobile: string | null;
  dob: string | null;
  department: string | null;
  designation: string | null;
  joiningDate: string | null;
  isActive: boolean;
  createdAt: string;
  role: { id: number; name: string; isSystem: boolean };
  /** role applies for leave: counted in headcount, holds balances */
  isTracked: boolean;
  manager: { id: string; name: string; email: string } | null;
  /** staff account: the same person's employee account */
  linkedAccount: LinkedAccount | null;
  /** employee account: the staff account that links to it */
  linkedFrom: LinkedAccount | null;
}

export interface LinkedAccount {
  id: string;
  name: string;
  email: string;
  isActive: boolean;
}

export interface BalanceView {
  id: number;
  leaveTypeId: number;
  leaveType: string;
  leaveTypeActive: boolean;
  year: number;
  allocated: number;
  carriedForward: number;
  used: number;
  pending: number;
  remaining: number;
  adjustments: {
    id: string;
    delta: number;
    reason: string;
    createdAt: string;
    changedBy: string;
  }[];
}

export interface RoleView {
  id: number;
  name: string;
  description: string | null;
  permissions: Permission[];
  isSystem: boolean;
  userCount: number;
}

// ------------------------------------------------------------------ planned leave

export type PlanStatus = RequestStatus;
export type PlanAction = 'LEAVE' | 'WFH' | 'OFFICE';

export interface PlanSegmentView {
  id: string;
  type: RequestType;
  leaveType: { id: number; name: string } | null;
  startDate: string;
  endDate: string;
  isHalfDay: boolean;
  halfDaySession: 'FIRST_HALF' | 'SECOND_HALF' | null;
  totalDays: number;
  status: RequestStatus;
  overBalance: boolean;
  exceedsWfhLimit: boolean;
}

export interface PlanTotals {
  leave: { leaveTypeId: number; name: string; days: number }[];
  wfhDays: number;
  totalDays: number;
}

export interface PlanView {
  id: string;
  status: PlanStatus;
  reason: string | null;
  startDate: string;
  endDate: string;
  submittedAt: string;
  autoApproveAt: string | null;
  decidedAt: string | null;
  autoApproved: boolean;
  decisionNote: string | null;
  autoApproveSkippedReason: string | null;
  employee: {
    id: string;
    empCode: string;
    name: string;
    department: string | null;
    designation: string | null;
  };
  decidedBy: { id: string; name: string } | null;
  segments: PlanSegmentView[];
  totals: PlanTotals;
  warnings: { overBalance: boolean; exceedsWfhLimit: boolean };
}

export interface MyPlanView extends PlanView {
  canCancel: boolean;
}

export interface ApprovalPlanItem extends PlanView {
  kind: 'PLAN';
  selfApproval: boolean;
}

export type ApprovalListItem = ApprovalItem | ApprovalPlanItem;

export interface PlanDayRow {
  date: string;
  status: 'WORKING' | 'WEEKEND' | 'HOLIDAY';
  holiday: string | null;
  action: PlanAction | null;
  leaveTypeId: number | null;
  halfDay: 'FIRST_HALF' | 'SECOND_HALF' | null;
}

export interface PlanIssue {
  code: string;
  severity: 'error' | 'warning' | 'info';
  message: string;
  segment: { startDate: string; endDate: string } | null;
}

export interface PlanPreview {
  days: PlanDayRow[];
  segments: Omit<PlanSegmentView, 'id' | 'status'>[];
  totals: PlanTotals;
  balances: {
    leaveTypeId: number;
    name: string;
    year: number;
    remaining: number;
    requested: number;
    after: number;
  }[];
  wfhByMonth: {
    month: string;
    existing: number;
    planned: number;
    total: number;
    limit: number;
    exceeds: boolean;
  }[];
  issues: PlanIssue[];
  canSubmit: boolean;
  autoApproveAt: string | null;
  autoApproveWorkingDays: number;
}

// ------------------------------------------------------------------ attendance

export type LocationStatus = 'OK' | 'DENIED' | 'UNAVAILABLE' | 'TIMEOUT';
export type DurationStatus = 'SHORT' | 'EXACT' | 'EXTRA';
export type DayType = 'WORKING' | 'WEEKEND' | 'HOLIDAY' | 'LEAVE' | 'WFH';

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
  /** The server's clock (ISO 8601 UTC) when this was answered. */
  serverNow: string;
  enabled: boolean;
  date: string;
  dayType: DayType;
  consentRequired: boolean;
  locationPolicy: 'FLAG' | 'REQUIRE' | 'OFF';
  requiredMinutes: number;
  wfhRequiresCheckIn: boolean;
  record: AttendanceRecordView | null;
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

// ------------------------------------------------------------------ comp-off & profile

export type CompOffStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface CompOffView {
  id: string;
  workDate: string;
  days: number;
  reason: string;
  status: CompOffStatus;
  decisionNote: string | null;
  decidedAt: string | null;
  createdAt: string;
  user: { id: string; empCode: string; name: string; department: string | null };
  decidedBy: { id: string; name: string } | null;
}

export interface UserProfileView {
  id: string;
  empCode: string;
  name: string;
  email: string;
  mobile: string | null;
  dob: string | null;
  department: string | null;
  designation: string | null;
  joiningDate: string | null;
  mustChangePassword: boolean;
  passwordChangedAt: string | null;
  role: { id: number; name: string; isSystem: boolean };
  manager: { id: string; name: string; email: string } | null;
  linkedAccount: LinkedAccount | null;
  linkedFrom: LinkedAccount | null;
}
