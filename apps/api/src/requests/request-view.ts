import type { HalfDaySession, Prisma, RequestStatus, RequestType } from '@prisma/client';
import { toIsoDate } from '../common/dates';

/** Relations loaded for every request returned by the API. */
export const REQUEST_INCLUDE = {
  leaveType: { select: { id: true, name: true, isPaid: true, hasBalance: true } },
  user: {
    select: {
      id: true,
      empCode: true,
      name: true,
      department: true,
      designation: true,
      role: { select: { name: true } },
    },
  },
  approvals: {
    orderBy: { actedAt: 'desc' },
    take: 1,
    include: { approver: { select: { id: true, name: true } } },
  },
} satisfies Prisma.RequestInclude;

export type RequestWithRelations = Prisma.RequestGetPayload<{ include: typeof REQUEST_INCLUDE }>;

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
  /** latest decision (approve / reject / reversal) */
  decision: {
    status: RequestStatus;
    comments: string | null;
    actedAt: string;
    /** null for an automatic decision (planned leave auto-approval) */
    approver: { id: string; name: string } | null;
    isAutomatic: boolean;
  } | null;
}

export function toRequestView(
  r: RequestWithRelations,
  names: ReadonlyMap<string, string> = new Map(),
): RequestView {
  const decision = r.approvals[0];
  return {
    id: r.id,
    type: r.type,
    leaveType: r.leaveType,
    startDate: toIsoDate(r.startDate),
    endDate: toIsoDate(r.endDate),
    isHalfDay: r.isHalfDay,
    halfDaySession: r.halfDaySession,
    totalDays: Number(r.totalDays),
    reason: r.reason,
    status: r.status,
    overBalance: r.overBalance,
    exceedsWfhLimit: r.exceedsWfhLimit,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    user: {
      id: r.user.id,
      empCode: r.user.empCode,
      name: r.user.name,
      department: r.user.department,
      designation: r.user.designation,
      role: r.user.role.name,
    },
    onBehalfBy: r.onBehalfById
      ? { id: r.onBehalfById, name: names.get(r.onBehalfById) ?? 'Unknown' }
      : null,
    decision: decision
      ? {
          status: decision.status,
          comments: decision.comments,
          actedAt: decision.actedAt.toISOString(),
          approver: decision.approver,
          isAutomatic: decision.isAutomatic,
        }
      : null,
  };
}
