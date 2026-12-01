import { Injectable } from '@nestjs/common';
import type { Db } from '../audit/audit.service';
import { todayInTimezone, toIsoDate, type WorkingDayRules } from '../common/dates';
import { HolidayCalendarService } from '../holidays/holiday-calendar.service';
import {
  type BalanceSnapshot,
  type Evaluation,
  type EvaluationContext,
  evaluateRequest,
  type ExistingRequest,
  type Issue,
  type RequestDraft,
} from '../requests/request-rules';
import { RequestsService } from '../requests/requests.service';
import { SettingsService } from '../settings/settings.service';
import {
  buildPlan,
  type PlanBuild,
  type PlanDayInput,
  rulesWindow,
  type SegmentDraft,
} from './plan-segments';

export interface PlanIssueView {
  code: string;
  severity: Issue['severity'];
  message: string;
  /** the segment it is about, when it is about one */
  segment: { startDate: string; endDate: string } | null;
}

export interface EvaluatedSegment {
  segment: SegmentDraft;
  evaluation: Evaluation;
  leaveType: EvaluationContext['leaveType'];
}

export interface BalanceAfter {
  leaveTypeId: number;
  name: string;
  year: number;
  /** before this plan */
  remaining: number;
  requested: number;
  after: number;
}

export interface WfhMonthPlan {
  month: string;
  /** approved + pending WFH already in that month */
  existing: number;
  /** WFH days this plan adds */
  planned: number;
  total: number;
  limit: number;
  exceeds: boolean;
}

export interface PlanEvaluation {
  build: PlanBuild;
  segments: EvaluatedSegment[];
  issues: PlanIssueView[];
  canSubmit: boolean;
  balances: BalanceAfter[];
  wfhByMonth: WfhMonthPlan[];
  rules: WorkingDayRules;
  today: Date;
}

/** Leave days a plan already holds (`leaveTypeId:year` -> days), when it re-checks itself. */
export type HeldDays = ReadonlyMap<string, number>;
export const heldKey = (leaveTypeId: number, year: number): string => `${leaveTypeId}:${year}`;

/**
 * Checks a plan with the SAME rules as a single request (RequestsService.contextFor +
 * evaluateRequest), segment by segment in date order. Every earlier segment is added to the
 * next one's context: as an existing pending request (overlap, WFH monthly count) and as pending
 * leave days (balance). So the balance is checked in aggregate per leave type, the WFH limit
 * across the whole plan and across months, and nothing is copied from the request rules.
 */
@Injectable()
export class PlanEvaluator {
  constructor(
    private readonly requests: RequestsService,
    private readonly calendar: HolidayCalendarService,
    private readonly settings: SettingsService,
  ) {}

  today(): Date {
    return todayInTimezone(this.settings.get('companyTimezone'));
  }

  /** Builds the segments from the employee's choices, then evaluates them. */
  async evaluateDraft(
    db: Db,
    userId: string,
    input: { startDate: Date; endDate: Date; days: readonly PlanDayInput[] },
    submittedAt: Date,
  ): Promise<PlanEvaluation> {
    const today = this.today();
    const window = rulesWindow(
      today,
      input.startDate,
      input.endDate,
      this.settings.get('plannedLeaveAutoApproveWorkingDays'),
    );
    const [rules, holidays] = await Promise.all([
      this.calendar.rulesFor(window.from, window.to, db),
      db.holiday.findMany({
        where: { date: { gte: input.startDate, lte: input.endDate } },
        select: { date: true, name: true },
      }),
    ]);
    const build = buildPlan(input, {
      rules,
      holidayNames: new Map(holidays.map((h) => [toIsoDate(h.date), h.name])),
      today,
      maxCalendarDays: this.settings.get('plannedLeaveMaxCalendarDays'),
      allowPastDates: this.settings.get('plannedLeaveAllowPastDates'),
    });
    const segments = await this.evaluateSegments(db, userId, build.segments, {
      submittedAt,
      allowPastDates: this.settings.get('plannedLeaveAllowPastDates'),
    });
    return this.summarise(build, segments, rules, today);
  }

  /**
   * Evaluates segments in order. `excludeIds` / `held`: when a stored plan re-checks itself
   * (auto-approval), its own segments are left out of "others" and its own pending days out of
   * the balance, so it is measured exactly as on the day it was submitted.
   */
  async evaluateSegments(
    db: Db,
    userId: string,
    segments: readonly SegmentDraft[],
    options: {
      submittedAt: Date;
      allowPastDates: boolean;
      excludeIds?: readonly string[];
      held?: HeldDays;
    },
  ): Promise<EvaluatedSegment[]> {
    const out: EvaluatedSegment[] = [];
    const earlier: ExistingRequest[] = [];
    const earlierDays = new Map<string, number>();

    for (const [index, segment] of segments.entries()) {
      const draft: RequestDraft = {
        type: segment.type,
        leaveTypeId: segment.leaveTypeId,
        startDate: segment.startDate,
        endDate: segment.endDate,
        isHalfDay: segment.isHalfDay,
        halfDaySession: segment.halfDaySession,
      };
      const base = await this.requests.contextFor(db, userId, draft, {
        excludeIds: options.excludeIds,
      });
      const ctx: EvaluationContext = {
        ...base,
        settings: { ...base.settings, allowPastDates: options.allowPastDates },
        others: [...base.others, ...earlier],
        balances: this.adjustBalances(base, segment, earlierDays, options.held),
      };
      const evaluation = evaluateRequest(draft, ctx);
      out.push({ segment, evaluation, leaveType: base.leaveType });

      earlier.push({
        id: `plan-segment-${index}`,
        type: segment.type,
        status: 'PENDING',
        createdAt: new Date(options.submittedAt.getTime() + index),
        startDate: segment.startDate,
        endDate: segment.endDate,
        isHalfDay: segment.isHalfDay,
        halfDaySession: segment.halfDaySession,
      });
      if (segment.type === 'LEAVE' && segment.leaveTypeId !== null) {
        for (const [year, days] of evaluation.byYear) {
          const key = heldKey(segment.leaveTypeId, year);
          earlierDays.set(key, (earlierDays.get(key) ?? 0) + days);
        }
      }
    }
    return out;
  }

  private adjustBalances(
    ctx: EvaluationContext,
    segment: SegmentDraft,
    earlierDays: ReadonlyMap<string, number>,
    held: HeldDays | undefined,
  ): Map<number, BalanceSnapshot> {
    const balances = new Map(ctx.balances);
    const type = ctx.leaveType;
    if (segment.type !== 'LEAVE' || !type) return balances;
    const years = new Set([
      ...balances.keys(),
      segment.startDate.getUTCFullYear(),
      segment.endDate.getUTCFullYear(),
    ]);
    for (const year of years) {
      const key = heldKey(type.id, year);
      const delta = (earlierDays.get(key) ?? 0) - (held?.get(key) ?? 0);
      if (delta === 0) continue;
      const snap = balances.get(year) ?? {
        allocated: type.defaultDays,
        carriedForward: 0,
        used: 0,
        pending: 0,
      };
      balances.set(year, { ...snap, pending: snap.pending + delta });
    }
    return balances;
  }

  summarise(
    build: PlanBuild,
    segments: EvaluatedSegment[],
    rules: WorkingDayRules,
    today: Date,
  ): PlanEvaluation {
    const issues: PlanIssueView[] = build.issues.map((i) => ({
      code: i.code,
      severity: 'error' as const,
      message: i.message,
      segment: null,
    }));
    const seen = new Set(issues.map((i) => `${i.code}|${i.message}`));
    for (const s of segments) {
      for (const issue of s.evaluation.issues) {
        const key = `${issue.code}|${issue.message}`;
        if (seen.has(key)) continue;
        seen.add(key);
        issues.push({
          code: issue.code,
          severity: issue.severity,
          message: issue.message,
          segment: {
            startDate: toIsoDate(s.segment.startDate),
            endDate: toIsoDate(s.segment.endDate),
          },
        });
      }
    }

    const balances = new Map<string, BalanceAfter>();
    for (const s of segments) {
      if (!s.leaveType) continue;
      for (const line of s.evaluation.balance) {
        const key = heldKey(s.leaveType.id, line.year);
        const current = balances.get(key);
        balances.set(key, {
          leaveTypeId: s.leaveType.id,
          name: s.leaveType.name,
          year: line.year,
          remaining: current ? current.remaining : line.remaining,
          requested: (current?.requested ?? 0) + line.requested,
          after: line.after,
        });
      }
    }

    const months = new Map<string, WfhMonthPlan>();
    for (const s of segments) {
      for (const u of s.evaluation.wfhLimit) {
        const current = months.get(u.month);
        const planned = (current?.planned ?? 0) + u.requested;
        const existing = current ? current.existing : u.taken;
        const total = existing + planned;
        months.set(u.month, {
          month: u.month,
          existing,
          planned,
          total,
          limit: u.limit,
          exceeds: total > u.limit,
        });
      }
    }

    return {
      build,
      segments,
      issues,
      canSubmit: !issues.some((i) => i.severity === 'error'),
      balances: [...balances.values()].sort(
        (a, b) => a.name.localeCompare(b.name) || a.year - b.year,
      ),
      wfhByMonth: [...months.values()].sort((a, b) => a.month.localeCompare(b.month)),
      rules,
      today,
    };
  }
}
