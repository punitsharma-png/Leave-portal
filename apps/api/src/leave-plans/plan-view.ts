import type {
  HalfDaySession,
  PlanStatus,
  Prisma,
  RequestStatus,
  RequestType,
} from '@prisma/client';
import { toIsoDate } from '../common/dates';

/** Relations loaded for every plan returned by the API. */
export const PLAN_INCLUDE = {
  user: {
    select: { id: true, empCode: true, name: true, department: true, designation: true },
  },
  decidedBy: { select: { id: true, name: true } },
  requests: {
    orderBy: { startDate: 'asc' },
    include: { leaveType: { select: { id: true, name: true, hasBalance: true } } },
  },
  approvals: {
    orderBy: { actedAt: 'desc' },
    take: 1,
    select: { comments: true, isAutomatic: true },
  },
} satisfies Prisma.LeavePlanInclude;

export type PlanWithRelations = Prisma.LeavePlanGetPayload<{ include: typeof PLAN_INCLUDE }>;

export interface PlanSegmentView {
  id: string;
  type: RequestType;
  leaveType: { id: number; name: string } | null;
  startDate: string;
  endDate: string;
  isHalfDay: boolean;
  halfDaySession: HalfDaySession | null;
  totalDays: number;
  status: RequestStatus;
  overBalance: boolean;
  exceedsWfhLimit: boolean;
}

export interface PlanTotals {
  /** per leave type (Unpaid included) */
  leave: { leaveTypeId: number; name: string; days: number }[];
  wfhDays: number;
  /** leave + WFH working days */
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

export function planTotals(
  segments: Pick<PlanSegmentView, 'type' | 'leaveType' | 'totalDays'>[],
): PlanTotals {
  const leave = new Map<number, { leaveTypeId: number; name: string; days: number }>();
  let wfhDays = 0;
  for (const s of segments) {
    if (s.type === 'WFH') {
      wfhDays += s.totalDays;
    } else if (s.leaveType) {
      const row = leave.get(s.leaveType.id) ?? {
        leaveTypeId: s.leaveType.id,
        name: s.leaveType.name,
        days: 0,
      };
      row.days += s.totalDays;
      leave.set(s.leaveType.id, row);
    }
  }
  const leaveRows = [...leave.values()];
  return {
    leave: leaveRows,
    wfhDays,
    totalDays: wfhDays + leaveRows.reduce((sum, l) => sum + l.days, 0),
  };
}

export function toPlanView(p: PlanWithRelations): PlanView {
  const segments: PlanSegmentView[] = p.requests.map((r) => ({
    id: r.id,
    type: r.type,
    leaveType: r.leaveType ? { id: r.leaveType.id, name: r.leaveType.name } : null,
    startDate: toIsoDate(r.startDate),
    endDate: toIsoDate(r.endDate),
    isHalfDay: r.isHalfDay,
    halfDaySession: r.halfDaySession,
    totalDays: Number(r.totalDays),
    status: r.status,
    overBalance: r.overBalance,
    exceedsWfhLimit: r.exceedsWfhLimit,
  }));
  return {
    id: p.id,
    status: p.status,
    reason: p.reason,
    startDate: toIsoDate(p.startDate),
    endDate: toIsoDate(p.endDate),
    submittedAt: p.submittedAt.toISOString(),
    autoApproveAt: p.autoApproveAt ? p.autoApproveAt.toISOString() : null,
    decidedAt: p.decidedAt ? p.decidedAt.toISOString() : null,
    autoApproved: p.autoApproved,
    decisionNote: p.decisionNote,
    autoApproveSkippedReason: p.autoApproveSkippedReason,
    employee: p.user,
    decidedBy: p.decidedBy,
    segments,
    totals: planTotals(segments),
    warnings: {
      overBalance: segments.some((s) => s.overBalance),
      exceedsWfhLimit: segments.some((s) => s.exceedsWfhLimit),
    },
  };
}
