import { Injectable } from '@nestjs/common';
import { toIsoDate } from '../common/dates';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import type { CompOffDecidedData, CompOffSubmittedData } from './templates/comp-off-templates';
import type { Decider, PlanSummary, RequestSummary } from './templates';

export interface Person {
  id: string;
  name: string;
  email: string;
}

/** Loads what the email templates need (current data, at sending time). */
@Injectable()
export class EmailFactsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  async plan(planId: string): Promise<{
    summary: PlanSummary;
    requester: Person;
    decisionNote: string | null;
  } | null> {
    const p = await this.prisma.leavePlan.findUnique({
      where: { id: planId },
      include: {
        user: { select: { id: true, name: true, email: true } },
        requests: {
          orderBy: { startDate: 'asc' },
          include: { leaveType: { select: { name: true } } },
        },
      },
    });
    if (!p) return null;
    return {
      requester: p.user,
      decisionNote: p.decisionNote,
      summary: {
        planId: p.id,
        employeeName: p.user.name,
        startDate: toIsoDate(p.startDate),
        endDate: toIsoDate(p.endDate),
        reason: p.reason,
        // Only promised while auto-approval is on (a plan submitted earlier keeps its time).
        autoApproveAt:
          p.autoApproveAt && this.settings.get('plannedLeaveAutoApproveEnabled')
            ? p.autoApproveAt.toISOString()
            : null,
        autoApproveWorkingDays: this.settings.get('plannedLeaveAutoApproveWorkingDays'),
        segments: p.requests.map((r) => ({
          type: r.type,
          leaveTypeName: r.leaveType?.name ?? null,
          isHalfDay: r.isHalfDay,
          halfDaySession: r.halfDaySession,
          startDate: toIsoDate(r.startDate),
          endDate: toIsoDate(r.endDate),
          days: Number(r.totalDays),
          overBalance: r.overBalance,
          exceedsWfhLimit: r.exceedsWfhLimit,
        })),
      },
    };
  }

  async request(requestId: string): Promise<{ summary: RequestSummary; requester: Person } | null> {
    const r = await this.prisma.request.findUnique({
      where: { id: requestId },
      include: {
        user: { select: { id: true, name: true, email: true } },
        leaveType: { select: { name: true } },
      },
    });
    if (!r) return null;
    return {
      requester: r.user,
      summary: {
        requestId: r.id,
        employeeName: r.user.name,
        type: r.type,
        leaveTypeName: r.leaveType?.name ?? null,
        isHalfDay: r.isHalfDay,
        halfDaySession: r.halfDaySession,
        startDate: toIsoDate(r.startDate),
        endDate: toIsoDate(r.endDate),
        totalDays: Number(r.totalDays),
        reason: r.reason,
        overBalance: r.overBalance,
        exceedsWfhLimit: r.exceedsWfhLimit,
      },
    };
  }

  /** The latest decision on a request: who and their comment. */
  async latestDecision(
    requestId: string,
  ): Promise<{ decider: (Decider & Person) | null; comment: string | null }> {
    const a = await this.prisma.approval.findFirst({
      where: { requestId },
      orderBy: { actedAt: 'desc' },
      include: {
        approver: {
          select: { id: true, name: true, email: true, role: { select: { name: true } } },
        },
      },
    });
    if (!a) return { decider: null, comment: null };
    return {
      comment: a.comments,
      decider: a.approver
        ? {
            id: a.approver.id,
            name: a.approver.name,
            email: a.approver.email,
            roleName: a.approver.role.name,
          }
        : null,
    };
  }

  /** The claim with its employee, and the hours of that day's attendance when there are any. */
  async compOff(id: string): Promise<{
    data: CompOffSubmittedData;
    requester: Person;
  } | null> {
    const grant = await this.prisma.compOffGrant.findUnique({
      where: { id },
      include: { user: { select: { id: true, name: true, email: true, empCode: true } } },
    });
    if (!grant) return null;
    const attendance = await this.prisma.attendanceRecord.findFirst({
      where: { userId: grant.userId, date: grant.workDate },
      select: { workedMinutes: true },
    });
    return {
      requester: grant.user,
      data: {
        compOffId: grant.id,
        employeeName: grant.user.name,
        empCode: grant.user.empCode,
        workDate: toIsoDate(grant.workDate),
        days: Number(grant.days),
        reason: grant.reason,
        workedMinutes: attendance?.workedMinutes ?? null,
      },
    };
  }

  /** A decided claim: the employee, the approver and what the email says about the decision. */
  async compOffDecision(id: string): Promise<{
    data: CompOffDecidedData;
    requester: Person;
    decider: Decider & Person;
  } | null> {
    const grant = await this.prisma.compOffGrant.findUnique({
      where: { id },
      include: { user: { select: { id: true, name: true, email: true } } },
    });
    if (!grant) return null;
    const decider = await this.decider(grant.decidedById);
    if (!decider) return null;
    const creditedTo =
      grant.status === 'APPROVED' && grant.leaveTypeId !== null
        ? ((
            await this.prisma.leaveType.findUnique({
              where: { id: grant.leaveTypeId },
              select: { name: true },
            })
          )?.name ?? null)
        : null;
    return {
      requester: grant.user,
      decider,
      data: {
        compOffId: grant.id,
        workDate: toIsoDate(grant.workDate),
        days: Number(grant.days),
        decider: { name: decider.name, roleName: decider.roleName },
        creditedTo,
        comment: grant.decisionNote,
      },
    };
  }

  async people(ids: readonly string[]): Promise<Person[]> {
    if (ids.length === 0) return [];
    return this.prisma.user.findMany({
      where: { id: { in: [...ids] }, isActive: true },
      select: { id: true, name: true, email: true },
    });
  }

  async decider(userId: string | null): Promise<(Decider & Person) | null> {
    if (!userId) return null;
    const u = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, email: true, role: { select: { name: true } } },
    });
    return u ? { id: u.id, name: u.name, email: u.email, roleName: u.role.name } : null;
  }
}

/** "Priya Sharma (HR)" */
export function deciderLabel(d: Decider): string {
  return `${d.name} (${d.roleName})`;
}
