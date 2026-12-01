import { BadRequestException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { AuthUser } from '../auth/auth.types';
import { parseIsoDate } from '../common/dates';
import { HolidayCalendarService } from '../holidays/holiday-calendar.service';
import { PrismaService } from '../prisma/prisma.service';
import { conflicts } from '../requests/request-rules';
import { PLAN_INCLUDE, type PlanView, toPlanView } from '../leave-plans/plan-view';
import { REQUEST_INCLUDE, type RequestView, toRequestView } from '../requests/request-view';
import { likeLiteral } from '../common/search';
import { TRACKED_USER } from '../common/tracked';
import { SettingsService } from '../settings/settings.service';
import { WfhLimitService, type WfhLimitInfo } from '../requests/wfh-limit.service';
import { ApprovalRoutingService, groupUserWhere } from './approval-routing.service';
import type { ApprovalsQueryDto } from './dto/approvals.dto';

export interface TeamAway {
  /** approved leave / WFH of department colleagues that overlaps this request */
  people: { name: string; type: 'LEAVE' | 'WFH'; isHalfDay: boolean }[];
  onLeave: number;
  departmentSize: number;
  /** many teammates already away: at least 2 on leave AND at least a quarter of the department */
  warning: boolean;
}

export interface ApprovalItem extends RequestView {
  kind: 'REQUEST';
  /** requester's remaining balance of this leave type per year (LEAVE only) */
  balance: { year: number; remaining: number }[] | null;
  teamAway: TeamAway;
  /** this decision would be the sole-Admin self-approval fallback */
  selfApproval: boolean;
  /** WFH: the employee's WFH per month vs the limit, with the dates (null for leave / limit off) */
  wfhLimit: WfhLimitInfo | null;
}

/** A planned leave as one card: decided as a whole. */
export interface ApprovalPlanItem extends PlanView {
  kind: 'PLAN';
  selfApproval: boolean;
}

export type ApprovalListItem = ApprovalItem | ApprovalPlanItem;

const MAX_RESULTS = 200;

@Injectable()
export class ApprovalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly routing: ApprovalRoutingService,
    private readonly calendar: HolidayCalendarService,
    private readonly wfhLimit: WfhLimitService,
  ) {}

  private flagWhere(query: ApprovalsQueryDto): Prisma.RequestWhereInput {
    switch (query.flag) {
      case 'WFH_LIMIT':
        return { type: 'WFH', exceedsWfhLimit: true };
      case 'OVER_BALANCE':
        return { overBalance: true };
      case 'OLD_PENDING':
        return {
          status: 'PENDING',
          createdAt: {
            lt: new Date(Date.now() - this.settings.get('pendingAlertDays') * 86_400_000),
          },
        };
      case 'LINKED_HR':
        return { user: groupUserWhere('LINKED_HR') };
      default:
        return {};
    }
  }

  /**
   * What this user may decide (per approvalRouting): single requests (`kind: REQUEST`) and
   * planned leave (`kind: PLAN`, one card per plan; its segments never appear on their own).
   */
  async list(actor: AuthUser, query: ApprovalsQueryDto): Promise<ApprovalListItem[]> {
    const wantPlans = query.type === undefined || query.type === 'PLAN';
    const wantRequests = query.type !== 'PLAN' && !query.plan;
    const [requests, plans] = await Promise.all([
      wantRequests ? this.listRequests(actor, query) : [],
      wantPlans && !query.id && !query.leaveTypeId ? this.listPlans(actor, query) : [],
    ]);
    const at = (i: ApprovalListItem) => (i.kind === 'PLAN' ? i.submittedAt : i.createdAt);
    const pending = (query.status ?? 'PENDING') === 'PENDING';
    return [...requests, ...plans].sort((a, b) =>
      pending ? at(a).localeCompare(at(b)) : at(b).localeCompare(at(a)),
    );
  }

  private async listPlans(actor: AuthUser, query: ApprovalsQueryDto): Promise<ApprovalPlanItem[]> {
    const decidable = await this.routing.decidablePlanWhere(actor);
    if (!decidable) return [];
    const from = query.from ? this.date(query.from) : undefined;
    const to = query.to ? this.date(query.to) : undefined;
    const status = query.status ?? 'PENDING';
    const flag: Prisma.LeavePlanWhereInput =
      query.flag === 'WFH_LIMIT'
        ? { requests: { some: { exceedsWfhLimit: true } } }
        : query.flag === 'OVER_BALANCE'
          ? { requests: { some: { overBalance: true } } }
          : query.flag === 'OLD_PENDING'
            ? {
                status: 'PENDING',
                submittedAt: {
                  lt: new Date(Date.now() - this.settings.get('pendingAlertDays') * 86_400_000),
                },
              }
            : query.flag === 'LINKED_HR'
              ? { user: groupUserWhere('LINKED_HR') }
              : {};
    const rows = await this.prisma.leavePlan.findMany({
      where: {
        AND: [decidable.where, flag],
        status,
        user: {
          ...(query.scope === 'team' ? { managerId: actor.id } : {}),
          ...(query.department ? { department: query.department } : {}),
          ...(query.q
            ? {
                OR: [
                  { name: { contains: likeLiteral(query.q), mode: 'insensitive' } },
                  { empCode: { contains: likeLiteral(query.q), mode: 'insensitive' } },
                ],
              }
            : {}),
        },
        ...(query.plan ? { id: query.plan } : {}),
        ...(to ? { startDate: { lte: to } } : {}),
        ...(from ? { endDate: { gte: from } } : {}),
      },
      include: PLAN_INCLUDE,
      orderBy: status === 'PENDING' ? [{ submittedAt: 'asc' }] : [{ decidedAt: 'desc' }],
      take: MAX_RESULTS,
    });
    return rows.map((p) => ({
      ...toPlanView(p),
      kind: 'PLAN' as const,
      selfApproval: decidable.selfApprovalUserIds.has(p.userId),
    }));
  }

  private async listRequests(actor: AuthUser, query: ApprovalsQueryDto): Promise<ApprovalItem[]> {
    const decidable = await this.routing.decidableRequestWhere(actor);
    if (!decidable) return [];
    const from = query.from ? this.date(query.from) : undefined;
    const to = query.to ? this.date(query.to) : undefined;
    if (from && to && to < from) throw new BadRequestException('"to" must be on or after "from"');

    const where: Prisma.RequestWhereInput = {
      AND: [decidable.where, this.flagWhere(query)],
      // Plan segments are decided with their plan.
      planId: null,
      status: query.status ?? 'PENDING',
      user: {
        ...(query.scope === 'team' ? { managerId: actor.id } : {}),
        ...(query.department ? { department: query.department } : {}),
        ...(query.q
          ? {
              OR: [
                { name: { contains: likeLiteral(query.q), mode: 'insensitive' } },
                { empCode: { contains: likeLiteral(query.q), mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      ...(query.type === 'LEAVE' ? { type: 'LEAVE' } : {}),
      ...(query.type === 'WFH' ? { type: 'WFH' } : {}),
      ...(query.type === 'HALF_DAY' ? { isHalfDay: true } : {}),
      ...(query.leaveTypeId ? { leaveTypeId: query.leaveTypeId } : {}),
      ...(query.id ? { id: query.id } : {}),
      ...(to ? { startDate: { lte: to } } : {}),
      ...(from ? { endDate: { gte: from } } : {}),
    };
    const rows = await this.prisma.request.findMany({
      where,
      include: REQUEST_INCLUDE,
      orderBy:
        (query.status ?? 'PENDING') === 'PENDING'
          ? [{ createdAt: 'asc' }]
          : [{ updatedAt: 'desc' }],
      take: MAX_RESULTS,
    });
    if (rows.length === 0) return [];

    const [names, balances, teamAway, wfh] = await Promise.all([
      this.onBehalfNames(rows),
      this.balances(rows),
      this.teamAway(rows),
      Promise.all(
        rows.map(
          async (r) => [r.id, r.type === 'WFH' ? await this.wfhLimit.infoFor(r) : null] as const,
        ),
      ),
    ]);
    const wfhById = new Map(wfh);
    return rows.map((r) => ({
      kind: 'REQUEST' as const,
      ...toRequestView(r, names),
      balance: balances.get(r.id) ?? null,
      teamAway: teamAway.get(r.id) ?? { people: [], onLeave: 0, departmentSize: 0, warning: false },
      selfApproval: decidable.selfApprovalUserIds.has(r.userId),
      wfhLimit: wfhById.get(r.id) ?? null,
    }));
  }

  /** Values for the filter dropdowns. */
  async filters(): Promise<{ departments: string[]; leaveTypes: { id: number; name: string }[] }> {
    const [users, leaveTypes] = await Promise.all([
      this.prisma.user.findMany({
        where: { department: { not: null } },
        distinct: ['department'],
        select: { department: true },
        orderBy: { department: 'asc' },
      }),
      this.prisma.leaveType.findMany({ select: { id: true, name: true }, orderBy: { id: 'asc' } }),
    ]);
    return {
      departments: users.map((u) => u.department).filter((d): d is string => d !== null),
      leaveTypes,
    };
  }

  private async balances(
    rows: {
      id: string;
      userId: string;
      type: string;
      leaveTypeId: number | null;
      startDate: Date;
      endDate: Date;
    }[],
  ): Promise<Map<string, { year: number; remaining: number }[]>> {
    const leave = rows.filter((r) => r.type === 'LEAVE' && r.leaveTypeId !== null);
    if (leave.length === 0) return new Map();
    const stored = await this.prisma.leaveBalance.findMany({
      where: { userId: { in: [...new Set(leave.map((r) => r.userId))] } },
    });
    const out = new Map<string, { year: number; remaining: number }[]>();
    for (const r of leave) {
      const years = [...new Set([r.startDate.getUTCFullYear(), r.endDate.getUTCFullYear()])];
      out.set(
        r.id,
        years.map((year) => {
          const b = stored.find(
            (s) => s.userId === r.userId && s.leaveTypeId === r.leaveTypeId && s.year === year,
          );
          const remaining = b
            ? Number(b.allocated) + Number(b.carriedForward) - Number(b.used) - Number(b.pending)
            : 0;
          return { year, remaining };
        }),
      );
    }
    return out;
  }

  private async teamAway(
    rows: {
      id: string;
      userId: string;
      startDate: Date;
      endDate: Date;
      isHalfDay: boolean;
      halfDaySession: 'FIRST_HALF' | 'SECOND_HALF' | null;
      user: { department: string | null };
    }[],
  ): Promise<Map<string, TeamAway>> {
    const departments = [
      ...new Set(rows.map((r) => r.user.department).filter((d): d is string => d !== null)),
    ];
    const out = new Map<string, TeamAway>();
    if (departments.length === 0) return out;

    const min = new Date(Math.min(...rows.map((r) => r.startDate.getTime())));
    const max = new Date(Math.max(...rows.map((r) => r.endDate.getTime())));
    const [approved, sizes, rules] = await Promise.all([
      this.prisma.request.findMany({
        where: {
          status: 'APPROVED',
          startDate: { lte: max },
          endDate: { gte: min },
          user: { ...TRACKED_USER, department: { in: departments } },
        },
        select: {
          userId: true,
          type: true,
          startDate: true,
          endDate: true,
          isHalfDay: true,
          halfDaySession: true,
          user: { select: { name: true, department: true } },
        },
      }),
      this.prisma.user.groupBy({
        by: ['department'],
        where: { ...TRACKED_USER, department: { in: departments } },
        _count: { _all: true },
      }),
      this.calendar.rulesFor(min, max),
    ]);
    const sizeOf = new Map(sizes.map((s) => [s.department, s._count._all]));

    for (const r of rows) {
      const dept = r.user.department;
      if (!dept) continue;
      const seen = new Set<string>();
      const people: TeamAway['people'] = [];
      for (const a of approved) {
        if (a.userId === r.userId || a.user.department !== dept) continue;
        // any shared working day counts (sessions are irrelevant for "is the person around")
        if (
          !conflicts(
            { ...r, isHalfDay: false, halfDaySession: null },
            { ...a, isHalfDay: false, halfDaySession: null },
            rules,
          )
        ) {
          continue;
        }
        const key = `${a.userId}:${a.type}`;
        if (seen.has(key)) continue;
        seen.add(key);
        people.push({ name: a.user.name, type: a.type, isHalfDay: a.isHalfDay });
      }
      const onLeave = new Set(people.filter((p) => p.type === 'LEAVE').map((p) => p.name)).size;
      const departmentSize = sizeOf.get(dept) ?? 0;
      out.set(r.id, {
        people,
        onLeave,
        departmentSize,
        warning: onLeave >= 2 && onLeave * 4 >= departmentSize,
      });
    }
    return out;
  }

  private async onBehalfNames(
    rows: { onBehalfById: string | null }[],
  ): Promise<Map<string, string>> {
    const ids = [
      ...new Set(rows.map((r) => r.onBehalfById).filter((id): id is string => id !== null)),
    ];
    if (ids.length === 0) return new Map();
    const users = await this.prisma.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });
    return new Map(users.map((u) => [u.id, u.name]));
  }

  private date(value: string): Date {
    try {
      return parseIsoDate(value);
    } catch {
      throw new BadRequestException(`"${value}" is not a valid date`);
    }
  }
}
