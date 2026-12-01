import { HalfDaySession, Prisma, PrismaClient, RequestStatus, RequestType } from '@prisma/client';
import { hashPassword } from '../src/common/password';
import {
  addDays,
  eachDate,
  isWorkingDay,
  parseIsoDate,
  shiftWorkingDays,
  todayInTimezone,
  toIsoDate,
  workingDaysByYear,
  type WorkingDayRules,
} from '../src/common/dates';
import {
  SYSTEM_ROLE_PERMISSIONS,
  SYSTEM_ROLES,
  type SystemRoleName,
} from '../src/common/permissions';
import { DEFAULT_SETTINGS, SETTING_KEYS } from '../src/settings/settings.defaults';

const prisma = new PrismaClient();

const DEMO_PASSWORDS: Record<SystemRoleName, string> = {
  ADMIN: 'Admin@123',
  HR: 'Hr@12345',
  EMPLOYEE: 'Employee@123',
};

const ROLE_DESCRIPTIONS: Record<SystemRoleName, string> = {
  ADMIN: 'Full access to every module and setting',
  HR: 'Approves requests and manages the holiday calendar',
  EMPLOYEE: 'Applies for leave / WFH and views own requests',
};

/** Sick + Casual = 20 paid days with a balance; Unpaid has no quota and never touches balances. */
const LEAVE_TYPES = [
  { name: 'Sick', defaultDays: 10, hasBalance: true, isPaid: true, carryForward: true },
  { name: 'Casual', defaultDays: 10, hasBalance: true, isPaid: true, carryForward: true },
  { name: 'Unpaid', defaultDays: 0, hasBalance: false, isPaid: false, carryForward: false },
] as const;
type LeaveTypeName = (typeof LEAVE_TYPES)[number]['name'];

interface SeedUser {
  empCode: string;
  name: string;
  email: string;
  role: SystemRoleName;
  department: string;
  designation: string;
  mobile: string;
  dob: string;
  joiningDate: string;
  /** staff accounts only: empCode of the same person's employee account */
  linkedTo?: string;
}

const USERS: SeedUser[] = [
  {
    empCode: 'ADM001',
    name: 'Aarav Mehta',
    email: 'admin@acme.test',
    role: 'ADMIN',
    department: 'Management',
    designation: 'Operations Director',
    mobile: '9800000001',
    dob: '1984-03-12',
    joiningDate: '2015-06-01',
  },
  {
    empCode: 'HR001',
    name: 'Priya Sharma',
    email: 'hr@acme.test',
    role: 'HR',
    department: 'Human Resources',
    designation: 'HR Manager',
    mobile: '9800000002',
    dob: '1989-08-21',
    joiningDate: '2018-01-15',
    linkedTo: 'EMP007',
  },
  {
    empCode: 'EMP001',
    name: 'Rohan Verma',
    email: 'rohan@acme.test',
    role: 'EMPLOYEE',
    department: 'Engineering',
    designation: 'Software Engineer',
    mobile: '9800000011',
    dob: '1995-02-04',
    joiningDate: '2021-07-12',
  },
  {
    empCode: 'EMP002',
    name: 'Ananya Iyer',
    email: 'ananya@acme.test',
    role: 'EMPLOYEE',
    department: 'Design',
    designation: 'UI Designer',
    mobile: '9800000012',
    dob: '1996-11-19',
    joiningDate: '2022-03-01',
  },
  {
    empCode: 'EMP003',
    name: 'Vikram Singh',
    email: 'vikram@acme.test',
    role: 'EMPLOYEE',
    department: 'Sales',
    designation: 'Account Executive',
    mobile: '9800000013',
    dob: '1992-05-30',
    joiningDate: '2020-09-14',
  },
  {
    empCode: 'EMP004',
    name: 'Sneha Reddy',
    email: 'sneha@acme.test',
    role: 'EMPLOYEE',
    department: 'Marketing',
    designation: 'Marketing Specialist',
    mobile: '9800000014',
    dob: '1994-09-08',
    joiningDate: '2019-11-04',
  },
  {
    empCode: 'EMP005',
    name: 'Karan Patel',
    email: 'karan@acme.test',
    role: 'EMPLOYEE',
    department: 'Finance',
    designation: 'Accountant',
    mobile: '9800000015',
    dob: '1991-12-25',
    joiningDate: '2017-04-17',
  },
  {
    empCode: 'EMP006',
    name: 'Meera Nair',
    email: 'meera@acme.test',
    role: 'EMPLOYEE',
    department: 'Engineering',
    designation: 'QA Engineer',
    mobile: '9800000016',
    dob: '1997-07-07',
    joiningDate: '2023-02-20',
  },
  // Priya's employee account: she takes her own leave / WFH from here (linked from HR001).
  {
    empCode: 'EMP007',
    name: 'Priya Sharma',
    email: 'priya@acme.test',
    role: 'EMPLOYEE',
    department: 'Human Resources',
    designation: 'HR Manager',
    mobile: '9800000002',
    dob: '1989-08-21',
    joiningDate: '2018-01-15',
  },
];

/** Fixed-date holidays, seeded for last year and this year so six months of history is realistic. */
const HOLIDAYS: { monthDay: string; name: string }[] = [
  { monthDay: '01-01', name: "New Year's Day" },
  { monthDay: '01-26', name: 'Republic Day' },
  { monthDay: '05-01', name: 'Labour Day' },
  { monthDay: '08-15', name: 'Independence Day' },
  { monthDay: '10-02', name: 'Gandhi Jayanti' },
  { monthDay: '12-25', name: 'Christmas Day' },
];

interface SeedRequest {
  empCode: string;
  type: RequestType;
  leaveType?: LeaveTypeName;
  /** Working-day offsets from the anchor date (today, or the next working day). */
  from: number;
  to: number;
  halfDay?: HalfDaySession;
  reason: string;
  status: RequestStatus;
  decidedBy?: string;
  comment?: string;
  /** calendar days between submission and now (defaults: 3 days before the start, or yesterday) */
  submittedAgo?: number;
}

const REQUESTS: SeedRequest[] = [
  // Today: one on leave, one half day, two WFH, so the presence panel has data.
  {
    empCode: 'EMP001',
    type: 'LEAVE',
    leaveType: 'Casual',
    from: 0,
    to: 0,
    reason: 'Family function',
    status: 'APPROVED',
    decidedBy: 'HR001',
  },
  {
    empCode: 'EMP002',
    type: 'WFH',
    from: 0,
    to: 1,
    reason: 'Moving to a new flat this week',
    status: 'APPROVED',
    decidedBy: 'HR001',
    comment: 'Approved, stay reachable on chat',
  },
  {
    empCode: 'EMP003',
    type: 'LEAVE',
    leaveType: 'Sick',
    from: 0,
    to: 0,
    halfDay: 'FIRST_HALF',
    reason: 'Doctor appointment',
    status: 'APPROVED',
    decidedBy: 'HR001',
  },
  {
    empCode: 'EMP006',
    type: 'WFH',
    from: 0,
    to: 0,
    reason: 'Plumber visit at home',
    status: 'APPROVED',
    decidedBy: 'ADM001',
  },

  // The last six months: approved leave, WFH, half days and Unpaid, for the trend chart.
  {
    empCode: 'EMP004',
    type: 'LEAVE',
    leaveType: 'Unpaid',
    from: -120,
    to: -116,
    reason: 'Extended trip abroad',
    status: 'APPROVED',
    decidedBy: 'HR001',
  },
  {
    empCode: 'EMP002',
    type: 'LEAVE',
    leaveType: 'Casual',
    from: -110,
    to: -108,
    reason: 'Hometown visit',
    status: 'APPROVED',
    decidedBy: 'HR001',
  },
  {
    empCode: 'EMP006',
    type: 'LEAVE',
    leaveType: 'Casual',
    from: -100,
    to: -99,
    reason: 'Personal work',
    status: 'REJECTED',
    decidedBy: 'HR001',
    comment: 'Sprint demo that week',
  },
  {
    empCode: 'EMP001',
    type: 'LEAVE',
    leaveType: 'Unpaid',
    from: -95,
    to: -94,
    reason: 'Visa appointment in another city',
    status: 'APPROVED',
    decidedBy: 'HR001',
  },
  {
    empCode: 'EMP005',
    type: 'LEAVE',
    leaveType: 'Casual',
    from: -85,
    to: -85,
    halfDay: 'FIRST_HALF',
    reason: 'Bank visit',
    status: 'APPROVED',
    decidedBy: 'HR001',
  },
  {
    empCode: 'EMP007',
    type: 'LEAVE',
    leaveType: 'Casual',
    from: -75,
    to: -73,
    reason: 'Family wedding',
    status: 'APPROVED',
    decidedBy: 'ADM001',
  },
  {
    empCode: 'EMP003',
    type: 'LEAVE',
    leaveType: 'Sick',
    from: -70,
    to: -68,
    reason: 'Viral fever',
    status: 'APPROVED',
    decidedBy: 'HR001',
  },
  {
    empCode: 'EMP001',
    type: 'WFH',
    from: -60,
    to: -60,
    reason: 'Waiting for a repair',
    status: 'APPROVED',
    decidedBy: 'HR001',
  },
  {
    empCode: 'EMP006',
    type: 'LEAVE',
    leaveType: 'Sick',
    from: -55,
    to: -55,
    reason: 'Migraine',
    status: 'APPROVED',
    decidedBy: 'HR001',
  },
  {
    empCode: 'EMP002',
    type: 'WFH',
    from: -45,
    to: -45,
    halfDay: 'SECOND_HALF',
    reason: 'Parent-teacher meeting',
    status: 'APPROVED',
    decidedBy: 'HR001',
  },
  {
    empCode: 'EMP005',
    type: 'WFH',
    from: -40,
    to: -39,
    reason: 'Home renovation',
    status: 'APPROVED',
    decidedBy: 'HR001',
  },
  {
    empCode: 'EMP001',
    type: 'LEAVE',
    leaveType: 'Sick',
    from: -30,
    to: -29,
    reason: 'Fever',
    status: 'APPROVED',
    decidedBy: 'HR001',
  },
  {
    empCode: 'EMP003',
    type: 'WFH',
    from: -20,
    to: -20,
    reason: 'Car in service',
    status: 'APPROVED',
    decidedBy: 'HR001',
  },
  {
    empCode: 'EMP005',
    type: 'LEAVE',
    leaveType: 'Casual',
    from: -15,
    to: -15,
    reason: 'Plans changed',
    status: 'CANCELLED',
  },
  {
    empCode: 'EMP007',
    type: 'WFH',
    from: -10,
    to: -10,
    reason: 'Internet installation',
    status: 'APPROVED',
    decidedBy: 'ADM001',
  },
  {
    empCode: 'EMP004',
    type: 'WFH',
    from: -5,
    to: -5,
    reason: 'Waiting for a delivery',
    status: 'REJECTED',
    decidedBy: 'HR001',
    comment: 'Client visit is scheduled in office that day',
  },

  // Upcoming
  {
    empCode: 'EMP003',
    type: 'LEAVE',
    leaveType: 'Casual',
    from: 1,
    to: 3,
    reason: 'Short trip home',
    status: 'APPROVED',
    decidedBy: 'HR001',
  },
  {
    empCode: 'EMP002',
    type: 'LEAVE',
    leaveType: 'Casual',
    from: 15,
    to: 16,
    reason: "Sister's wedding",
    status: 'APPROVED',
    decidedBy: 'HR001',
  },
  {
    empCode: 'EMP006',
    type: 'LEAVE',
    leaveType: 'Casual',
    from: 12,
    to: 13,
    reason: 'Personal work',
    status: 'REJECTED',
    decidedBy: 'HR001',
    comment: 'Release week, please pick other dates',
  },
  // Pending, waiting longer than pendingAlertDays (2) -> "Needs attention"
  {
    empCode: 'EMP004',
    type: 'LEAVE',
    leaveType: 'Casual',
    from: 6,
    to: 10,
    reason: 'Vacation with family',
    status: 'PENDING',
    submittedAgo: 4,
  },
  {
    empCode: 'EMP001',
    type: 'LEAVE',
    leaveType: 'Unpaid',
    from: 20,
    to: 20,
    reason: 'Moving house',
    status: 'PENDING',
    submittedAgo: 5,
  },
  // From HR's own employee account: only Admin may decide it (LINKED_HR)
  {
    empCode: 'EMP007',
    type: 'LEAVE',
    leaveType: 'Casual',
    from: 8,
    to: 9,
    reason: 'Attending a conference',
    status: 'PENDING',
    submittedAgo: 3,
  },
  // Recent pending
  {
    empCode: 'EMP005',
    type: 'WFH',
    from: 3,
    to: 3,
    halfDay: 'SECOND_HALF',
    reason: 'Bank work in the afternoon',
    status: 'PENDING',
    submittedAgo: 1,
  },
];

/**
 * Days carried into this year by last year's rollover (credited to Casual, capped at 5).
 * Seeded as already done, so the demo shows "+N carried forward" and no rollover reminder.
 */
const CARRIED_IN: Record<string, number> = {
  EMP001: 3,
  EMP002: 5,
  EMP003: 1.5,
  EMP005: 5,
  EMP006: 2,
  EMP007: 4,
};

/** Sneha (EMP004): 2 approved WFH days this month plus a pending 3rd that goes over the limit. */
const WFH_LIMIT_EMPLOYEE = 'EMP004';

interface ResolvedRequest {
  spec: SeedRequest;
  userId: string;
  startDate: Date;
  endDate: Date;
  byYear: Map<number, number>;
  totalDays: number;
  createdAt: Date;
  exceedsWfhLimit: boolean;
}

async function clearDatabase(): Promise<void> {
  await prisma.$transaction([
    prisma.notification.deleteMany(),
    prisma.auditLog.deleteMany(),
    prisma.approval.deleteMany(),
    prisma.request.deleteMany(),
    prisma.balanceAdjustment.deleteMany(),
    prisma.leaveBalance.deleteMany(),
    prisma.holiday.deleteMany(),
    prisma.user.updateMany({ data: { linkedUserId: null } }),
    prisma.user.deleteMany(),
    prisma.leaveType.deleteMany(),
    prisma.role.deleteMany(),
    prisma.setting.deleteMany(),
  ]);
}

/** Balance rows for each tracked employee and every active leave type that has a balance. */
async function ensureBalances(userIdList: string[], year: number): Promise<void> {
  const types = await prisma.leaveType.findMany({ where: { isActive: true, hasBalance: true } });
  await prisma.leaveBalance.createMany({
    data: userIdList.flatMap((userId) =>
      types.map((t) => ({ userId, leaveTypeId: t.id, year, allocated: t.defaultDays })),
    ),
    skipDuplicates: true,
  });
}

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('Seed data is inconsistent');
  return value;
}

/** Working days per month ("YYYY-MM") of a date range (half day = 0.5). */
function daysByMonth(start: Date, end: Date, halfDay: boolean, rules: WorkingDayRules) {
  const out = new Map<string, number>();
  for (const d of eachDate(start, end)) {
    if (!isWorkingDay(d, rules)) continue;
    const month = toIsoDate(d).slice(0, 7);
    out.set(month, (out.get(month) ?? 0) + (halfDay ? 0.5 : 1));
  }
  return out;
}

const minDate = (a: Date, b: Date): Date => (a < b ? a : b);

/** 10:00 in the company time zone (Asia/Kolkata, UTC+5:30), `daysAgo` calendar days before today. */
function submittedAt(today: Date, daysAgo: number, now: Date): Date {
  const at = new Date(addDays(today, -daysAgo).getTime() + 4.5 * 3_600_000);
  return minDate(at, now);
}

async function main(): Promise<void> {
  // The seed replaces ALL data and creates accounts with well-known demo passwords.
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'Refusing to seed: NODE_ENV=production. The seed deletes data and creates demo accounts.',
    );
  }
  console.log('Seeding database (existing data will be replaced)...');
  await clearDatabase();

  const now = new Date();
  const today = todayInTimezone(DEFAULT_SETTINGS.companyTimezone);
  const year = today.getUTCFullYear();

  // Settings (every key, including the new ones)
  await prisma.setting.createMany({
    data: SETTING_KEYS.map((key) => ({
      key,
      value: (DEFAULT_SETTINGS[key] ?? Prisma.JsonNull) as Prisma.InputJsonValue,
    })),
  });

  // System roles
  const roleIds = new Map<SystemRoleName, number>();
  for (const name of Object.values(SYSTEM_ROLES)) {
    const role = await prisma.role.create({
      data: {
        name,
        description: ROLE_DESCRIPTIONS[name],
        permissions: SYSTEM_ROLE_PERMISSIONS[name],
        isSystem: true,
      },
    });
    roleIds.set(name, role.id);
  }

  // Leave types
  const leaveTypes = new Map<LeaveTypeName, { id: number; hasBalance: boolean }>();
  for (const lt of LEAVE_TYPES) {
    const created = await prisma.leaveType.create({ data: { ...lt } });
    leaveTypes.set(lt.name, { id: created.id, hasBalance: lt.hasBalance });
  }

  // Users, then links from staff accounts to the same person's employee account
  const hashes = new Map<SystemRoleName, string>();
  for (const role of Object.values(SYSTEM_ROLES)) {
    hashes.set(role, await hashPassword(DEMO_PASSWORDS[role]));
  }
  const userIds = new Map<string, string>();
  for (const u of USERS) {
    const user = await prisma.user.create({
      data: {
        empCode: u.empCode,
        name: u.name,
        email: u.email,
        mobile: u.mobile,
        dob: parseIsoDate(u.dob),
        department: u.department,
        designation: u.designation,
        joiningDate: parseIsoDate(u.joiningDate),
        passwordHash: required(hashes.get(u.role)),
        roleId: required(roleIds.get(u.role)),
      },
    });
    userIds.set(u.empCode, user.id);
  }
  for (const u of USERS) {
    if (!u.linkedTo) continue;
    await prisma.user.update({
      where: { id: required(userIds.get(u.empCode)) },
      data: { linkedUserId: required(userIds.get(u.linkedTo)) },
    });
  }

  // Tracked employees (role has leave.apply) are the only ones with balances.
  const tracked = USERS.filter((u) => SYSTEM_ROLE_PERMISSIONS[u.role].includes('leave.apply'));
  const trackedIds = new Set(tracked.map((u) => required(userIds.get(u.empCode))));
  await ensureBalances([...trackedIds], year);

  const adminId = required(userIds.get('ADM001'));

  // Last year's rollover, already done: carried days on this year's Casual + marker + audit
  const target = required(
    leaveTypes.get(DEFAULT_SETTINGS.carryForwardTargetLeaveType as LeaveTypeName),
  );
  for (const [empCode, days] of Object.entries(CARRIED_IN)) {
    await prisma.leaveBalance.update({
      where: {
        userId_leaveTypeId_year: {
          userId: required(userIds.get(empCode)),
          leaveTypeId: target.id,
          year,
        },
      },
      data: { carriedForward: days },
    });
  }
  const carriedTotal = Object.values(CARRIED_IN).reduce((a, b) => a + b, 0);
  const rolloverAt = new Date(Date.UTC(year, 0, 2, 4, 30));
  await prisma.setting.create({
    data: {
      key: `rolloverDone:${year - 1}`,
      value: {
        at: rolloverAt.toISOString(),
        byId: adminId,
        byName: 'Aarav Mehta',
        trigger: 'manual',
        employees: tracked.length,
        carried: carriedTotal,
        lapsed: 0,
      },
      updatedBy: adminId,
    },
  });
  await prisma.auditLog.create({
    data: {
      actorId: adminId,
      action: 'balances.rollover',
      entityType: 'LeaveBalance',
      entityId: String(year - 1),
      metadata: {
        fromYear: year - 1,
        toYear: year,
        trigger: 'manual',
        targetLeaveType: DEFAULT_SETTINGS.carryForwardTargetLeaveType,
        minDays: DEFAULT_SETTINGS.carryForwardMinDays,
        maxDays: DEFAULT_SETTINGS.carryForwardMaxDays,
        employees: tracked.length,
        carried: carriedTotal,
      },
      createdAt: rolloverAt,
    },
  });

  // Holidays (last year and this year), each year recorded as an upload in the audit log
  for (const y of [year - 1, year]) {
    await prisma.holiday.createMany({
      data: HOLIDAYS.map((h) => ({
        date: parseIsoDate(`${y}-${h.monthDay}`),
        name: h.name,
        year: y,
        createdById: adminId,
      })),
    });
    await prisma.auditLog.create({
      data: {
        actorId: adminId,
        action: 'holiday.imported',
        entityType: 'Holiday',
        metadata: { year: y, mode: 'replace', created: HOLIDAYS.length, updated: 0, deleted: 0 },
        createdAt: y === year ? submittedAt(today, 20, now) : new Date(Date.UTC(y, 0, 2, 5)),
      },
    });
  }

  const rules: WorkingDayRules = {
    weekendDays: DEFAULT_SETTINGS.weekendDays,
    holidays: new Set([year - 1, year].flatMap((y) => HOLIDAYS.map((h) => `${y}-${h.monthDay}`))),
  };
  let anchor = today;
  while (!isWorkingDay(anchor, rules)) anchor = addDays(anchor, 1);

  const resolve = (spec: SeedRequest, startDate: Date, endDate: Date): ResolvedRequest => {
    const isHalfDay = spec.halfDay !== undefined;
    const byYear = workingDaysByYear(startDate, endDate, rules, isHalfDay);
    const daysToStart = Math.round((today.getTime() - startDate.getTime()) / 86_400_000);
    const ago = spec.submittedAgo ?? (startDate <= today ? daysToStart + 3 : 1);
    return {
      spec,
      userId: required(userIds.get(spec.empCode)),
      startDate,
      endDate,
      byYear,
      totalDays: [...byYear.values()].reduce((a, b) => a + b, 0),
      createdAt: submittedAt(today, ago, now),
      exceedsWfhLimit: false,
    };
  };

  const resolved = REQUESTS.map((r) =>
    resolve(r, shiftWorkingDays(anchor, r.from, rules), shiftWorkingDays(anchor, r.to, rules)),
  );

  // Sneha's WFH-limit scenario: 3 free working days in the anchor's month (never the anchor
  // itself, so she is in office "today"): two approved, then a later pending 3rd.
  const snehaId = required(userIds.get(WFH_LIMIT_EMPLOYEE));
  const busy = resolved.filter(
    (r) => r.userId === snehaId && (r.spec.status === 'PENDING' || r.spec.status === 'APPROVED'),
  );
  const monthStart = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth(), 1));
  const monthEnd = addDays(
    new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + 1, 1)),
    -1,
  );
  const free = eachDate(monthStart, monthEnd).filter(
    (d) =>
      isWorkingDay(d, rules) &&
      d.getTime() !== anchor.getTime() &&
      !busy.some((r) => r.startDate <= d && r.endDate >= d),
  );
  if (free.length < 3) throw new Error('Not enough free working days for the WFH-limit scenario');
  const [wfh1, wfh2] = free;
  const wfh3 = free[free.length - 1];
  const base = { empCode: WFH_LIMIT_EMPLOYEE, type: 'WFH' as const, from: 0, to: 0 };
  resolved.push(
    resolve(
      {
        ...base,
        reason: 'Electrician visit',
        status: 'APPROVED',
        decidedBy: 'HR001',
        submittedAgo: 25,
      },
      wfh1,
      wfh1,
    ),
    resolve(
      {
        ...base,
        reason: 'Recovering from a cold',
        status: 'APPROVED',
        decidedBy: 'HR001',
        submittedAgo: 22,
      },
      wfh2,
      wfh2,
    ),
    resolve(
      { ...base, reason: 'Courier pickup at home', status: 'PENDING', submittedAgo: 1 },
      wfh3,
      wfh3,
    ),
  );

  // Sanity: no overlapping active requests per person.
  const active = resolved.filter(
    (r) => r.spec.status === 'PENDING' || r.spec.status === 'APPROVED',
  );
  for (const a of active) {
    for (const b of active) {
      if (a === b || a.userId !== b.userId) continue;
      const overlap = a.startDate <= b.endDate && b.startDate <= a.endDate;
      const splitHalves =
        a.spec.halfDay !== undefined &&
        b.spec.halfDay !== undefined &&
        a.spec.halfDay !== b.spec.halfDay;
      if (overlap && !splitHalves) {
        throw new Error(`Seed requests overlap for ${a.spec.empCode} on ${toIsoDate(a.startDate)}`);
      }
    }
  }

  // exceedsWfhLimit, exactly as it would have been computed at submission time:
  // WFH already approved/pending that month (submitted earlier) + this request > limit.
  const limit = DEFAULT_SETTINGS.wfhMonthlyLimit;
  resolved.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  if (limit !== null && DEFAULT_SETTINGS.wfhLimitMode !== 'OFF') {
    resolved.forEach((r, i) => {
      if (r.spec.type !== 'WFH') return;
      const mine = daysByMonth(r.startDate, r.endDate, r.spec.halfDay !== undefined, rules);
      const earlier = resolved
        .slice(0, i)
        .filter(
          (o) =>
            o.userId === r.userId &&
            o.spec.type === 'WFH' &&
            o.spec.status !== 'REJECTED' &&
            o.spec.status !== 'CANCELLED',
        );
      r.exceedsWfhLimit = [...mine].some(([month, days]) => {
        const taken = earlier.reduce(
          (t, o) =>
            t +
            (daysByMonth(o.startDate, o.endDate, o.spec.halfDay !== undefined, rules).get(month) ??
              0),
          0,
        );
        return taken + days > limit;
      });
    });
  }

  // Requests, approvals, balances and audit trail
  for (const r of resolved) {
    const { spec, userId } = r;
    const leaveType = spec.leaveType ? required(leaveTypes.get(spec.leaveType)) : null;
    const decidedAt = minDate(new Date(r.createdAt.getTime() + 86_400_000), now);
    const finalAt = spec.status === 'PENDING' ? r.createdAt : decidedAt;

    const request = await prisma.request.create({
      data: {
        userId,
        type: spec.type,
        leaveTypeId: leaveType?.id ?? null,
        startDate: r.startDate,
        endDate: r.endDate,
        isHalfDay: spec.halfDay !== undefined,
        halfDaySession: spec.halfDay ?? null,
        totalDays: r.totalDays,
        reason: spec.reason,
        status: spec.status,
        exceedsWfhLimit: r.exceedsWfhLimit,
        createdAt: r.createdAt,
        updatedAt: finalAt,
      },
    });
    await prisma.auditLog.create({
      data: {
        actorId: userId,
        action: 'request.submitted',
        entityType: 'Request',
        entityId: request.id,
        metadata: {
          type: spec.type,
          startDate: toIsoDate(r.startDate),
          endDate: toIsoDate(r.endDate),
          totalDays: r.totalDays,
          ...(r.exceedsWfhLimit ? { exceedsWfhLimit: true } : {}),
        },
        createdAt: r.createdAt,
      },
    });

    if (spec.decidedBy) {
      const approverId = required(userIds.get(spec.decidedBy));
      await prisma.approval.create({
        data: {
          requestId: request.id,
          approverId,
          status: spec.status,
          comments: spec.comment ?? null,
          actedAt: decidedAt,
        },
      });
      await prisma.auditLog.create({
        data: {
          actorId: approverId,
          action: spec.status === 'APPROVED' ? 'request.approved' : 'request.rejected',
          entityType: 'Request',
          entityId: request.id,
          metadata: { comment: spec.comment ?? null },
          createdAt: decidedAt,
        },
      });
    }
    if (spec.status === 'CANCELLED') {
      await prisma.auditLog.create({
        data: {
          actorId: userId,
          action: 'request.cancelled',
          entityType: 'Request',
          entityId: request.id,
          metadata: { reason: spec.reason },
          createdAt: decidedAt,
        },
      });
    }

    // Only leave types with a balance (Sick, Casual) touch balances; Unpaid and WFH never do.
    // PENDING adds to `pending`, APPROVED adds to `used`, split by calendar year.
    if (leaveType?.hasBalance && (spec.status === 'PENDING' || spec.status === 'APPROVED')) {
      if (!trackedIds.has(userId)) throw new Error(`${spec.empCode} is not a tracked employee`);
      for (const [y, days] of r.byYear) {
        await ensureBalances([userId], y);
        const data: Prisma.LeaveBalanceUpdateInput =
          spec.status === 'PENDING'
            ? { pending: { increment: days } }
            : { used: { increment: days } };
        await prisma.leaveBalance.update({
          where: { userId_leaveTypeId_year: { userId, leaveTypeId: leaveType.id, year: y } },
          data,
        });
      }
    }
  }

  console.log(
    `\nSeed complete: ${USERS.length} accounts, ${LEAVE_TYPES.length} leave types, ` +
      `${HOLIDAYS.length * 2} holidays (${year - 1}-${year}), ${resolved.length} requests anchored on ${toIsoDate(anchor)}.\n`,
  );
  console.log('Demo logins');
  console.log('--------------------------------------------------------------------------');
  for (const u of USERS) {
    const linked = u.linkedTo
      ? `  -> own leave via ${USERS.find((x) => x.empCode === u.linkedTo)?.email}`
      : '';
    console.log(
      `${u.role.padEnd(9)} ${u.empCode.padEnd(7)} ${u.email.padEnd(20)} ${DEMO_PASSWORDS[u.role].padEnd(13)}${linked}`,
    );
  }
  console.log('--------------------------------------------------------------------------');
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    void prisma.$disconnect();
  });
