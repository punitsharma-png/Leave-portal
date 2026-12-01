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
  'balances.manage',
  'attendance.mark',
  'attendance.view_all',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const SYSTEM_ROLES = {
  ADMIN: 'ADMIN',
  HR: 'HR',
  EMPLOYEE: 'EMPLOYEE',
} as const;

export type SystemRoleName = (typeof SYSTEM_ROLES)[keyof typeof SYSTEM_ROLES];

const HR_PERMISSIONS: Permission[] = [
  'dashboard.view',
  'dashboard.insights',
  'approvals.manage',
  'holidays.manage',
  'presence.view_history',
  'attendance.view_all',
];

/**
 * Only employees apply for leave / WFH. HR and Admin people use a separate, linked employee
 * account for their own leave, so the staff roles never hold leave.apply.
 */
export const SYSTEM_ROLE_PERMISSIONS: Record<SystemRoleName, Permission[]> = {
  EMPLOYEE: ['dashboard.view', 'leave.apply', 'request.view_own', 'attendance.mark'],
  HR: HR_PERMISSIONS,
  ADMIN: [...HR_PERMISSIONS, 'users.manage', 'roles.manage', 'settings.manage', 'balances.manage'],
};

/**
 * Permissions the HR and ADMIN system roles may never be granted: their people take leave and
 * check in with their linked EMPLOYEE account.
 */
export const STAFF_FORBIDDEN_PERMISSIONS: readonly Permission[] = [
  'leave.apply',
  'attendance.mark',
];

export function isStaffSystemRole(roleName: string): boolean {
  return roleName === SYSTEM_ROLES.ADMIN || roleName === SYSTEM_ROLES.HR;
}

/** A tracked employee: active and in a role that applies for leave (counted in headcount/presence). */
export const TRACKED_PERMISSION: Permission = 'leave.apply';

/** Human-readable labels for the Roles page. */
export const PERMISSION_DESCRIPTIONS: Record<Permission, string> = {
  'dashboard.view': 'View the dashboard, calendar and presence',
  'dashboard.insights': 'Staff dashboard: counts, needs attention, trends and activity',
  'presence.view_history': "See colleagues' leave and WFH on past and future dates",
  'leave.apply': 'Apply for leave, WFH or half day',
  'request.view_own': 'View own requests',
  'approvals.manage': 'Approve, reject or reverse requests',
  'holidays.manage': 'Manage the company holiday calendar',
  'users.manage': 'Add, edit and deactivate users',
  'roles.manage': 'Create roles and assign them to users',
  'settings.manage': 'Change business rules and leave types',
  'balances.manage': 'View and adjust employee leave balances',
  'attendance.mark': 'Check in and out, and see own attendance',
  'attendance.view_all': "View every employee's check-in, check-out and location",
};

export function isPermission(value: string): value is Permission {
  return (PERMISSIONS as readonly string[]).includes(value);
}
