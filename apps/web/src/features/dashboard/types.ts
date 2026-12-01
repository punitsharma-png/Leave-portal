import type { HalfDaySession, WfhLimitMode } from '@/lib/types';

export interface BalanceSummary {
  leaveTypeId: number;
  name: string;
  isPaid: boolean;
  allocated: number;
  carriedForward: number;
  used: number;
  pending: number;
  remaining: number;
}

export interface DashboardSummary {
  today: string;
  year: number;
  month: string;
  /** leave types with a balance (Sick, Casual) */
  balances: BalanceSummary[];
  /** all paid types with a balance together (Sick 10 + Casual 10 = 20, plus carried days) */
  paid: { total: number; used: number; pending: number; remaining: number };
  totalRemaining: number;
  /** leave types without a balance (Unpaid): approved days this year */
  unpaidTaken: { leaveTypeId: number; name: string; days: number }[];
  wfhThisMonth: number;
  wfhPendingThisMonth: number;
  /** null when the WFH check is off */
  wfhMonthlyLimit: number | null;
  wfhLimitMode: WfhLimitMode;
  /** approved + pending WFH this month reached the limit: the next request will be flagged */
  wfhAtLimit: boolean;
}

export interface PresencePerson {
  id: string;
  name: string;
  empCode: string;
  department: string | null;
  designation: string | null;
  leaveType?: string | null;
  isHalfDay?: boolean;
  halfDaySession?: HalfDaySession | null;
}

export interface Presence {
  date: string;
  status: 'WORKING' | 'WEEKEND' | 'HOLIDAY';
  holiday: string | null;
  inOffice: PresencePerson[];
  wfh: PresencePerson[];
  onLeave: PresencePerson[];
  departments: string[];
  /** tracked employees */
  headcount: number;
  /** the date asked for when it was hidden from this viewer and today was shown instead */
  requestedDate: string | null;
  fellBack: boolean;
  notice: string | null;
}

/**
 * Categorical order for the paid leave types in the donut (validated with the dataviz palette
 * checker: adjacent CVD and normal-vision separation pass). Kept clear of the brand red and of
 * the calendar status colours. Assigned by leave-type position, never cycled.
 */
export const SERIES_COLORS = ['#6a4ce2', '#00b894', '#257de0', '#f2a600', '#ee7fac', '#008a17'];
/** The "remaining" slice: neutral, so used days stand out. */
export const REMAINING_COLOR = '#E5E7EB';
