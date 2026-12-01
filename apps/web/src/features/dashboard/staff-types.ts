import type { RequestStatus, RequestType } from '@/lib/types';
import type { PresencePerson } from './types';

/** A page in the app plus its URL search params: every staff dashboard number links somewhere. */
export interface DashboardLink {
  path: string;
  query: Record<string, string>;
}

export interface TodayCounts {
  date: string;
  status: 'WORKING' | 'WEEKEND' | 'HOLIDAY';
  holiday: string | null;
  headcount: number;
  pendingApprovals: number;
  wfhToday: number;
  onLeaveToday: number;
  inOfficeToday: number;
  links: Record<'pendingApprovals' | 'wfhToday' | 'onLeaveToday' | 'inOfficeToday', DashboardLink>;
}

export interface AttentionItem {
  kind: string;
  severity: 'warning' | 'info';
  title: string;
  detail: string;
  link: DashboardLink;
}

export interface WhosOut {
  date: string;
  status: 'WORKING' | 'WEEKEND' | 'HOLIDAY';
  holiday: string | null;
  onLeave: PresencePerson[];
  wfh: PresencePerson[];
  next7: {
    date: string;
    status: 'WORKING' | 'WEEKEND' | 'HOLIDAY';
    holiday: string | null;
    away: number;
    onLeave: number;
    wfh: number;
    link: DashboardLink;
  }[];
}

export interface Trend {
  from: string;
  to: string;
  series: string[];
  months: { month: string; values: Record<string, number> }[];
}

export interface ActivityItem {
  id: string;
  at: string;
  action: string;
  /** null = the system (e.g. planned leave auto-approval) */
  actor: { id: string; name: string } | null;
  request: {
    id: string;
    employee: string;
    type: RequestType;
    leaveType: string | null;
    startDate: string;
    endDate: string;
    isHalfDay: boolean;
    status: RequestStatus;
  } | null;
  subject: string | null;
  link: DashboardLink;
}

/**
 * Fixed categorical order for the stacked trend bars (the dataviz-validated palette): Sick and
 * Casual match the employee donut, so a leave type keeps its colour everywhere.
 */
export const TREND_COLORS = ['#6a4ce2', '#00b894', '#257de0', '#f2a600', '#ee7fac', '#008a17'];
