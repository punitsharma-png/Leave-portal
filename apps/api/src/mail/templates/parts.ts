/**
 * JSON-safe data shared by the request / plan templates, and helpers that turn it into text.
 * Dates are ISO strings ("2026-12-10"), so the data survives EmailLog.payload for retries.
 */
import type { HalfDaySession, RequestType } from '@prisma/client';
import { describeKind, fmtDateRange, fmtDateTime, fmtDay, fmtDays } from '../../common/format';
import type { DetailRow } from './layout';
import type { RenderContext } from './types';

export interface RequestSummary {
  requestId: string;
  employeeName: string;
  type: RequestType;
  leaveTypeName: string | null;
  isHalfDay: boolean;
  halfDaySession: HalfDaySession | null;
  startDate: string;
  endDate: string;
  totalDays: number;
  reason: string | null;
  overBalance: boolean;
  exceedsWfhLimit: boolean;
}

export interface PlanSegment {
  type: RequestType;
  leaveTypeName: string | null;
  isHalfDay: boolean;
  halfDaySession: HalfDaySession | null;
  startDate: string;
  endDate: string;
  days: number;
  overBalance: boolean;
  exceedsWfhLimit: boolean;
}

export interface PlanSummary {
  planId: string;
  employeeName: string;
  startDate: string;
  endDate: string;
  reason: string | null;
  segments: PlanSegment[];
  /** null when auto-approval is off */
  autoApproveAt: string | null;
  /** working days the plan waits before auto-approval (for the wording) */
  autoApproveWorkingDays: number;
}

/** The decider, for From names and wording: "Priya Sharma (HR)". */
export interface Decider {
  name: string;
  roleName: string;
}

export const day = (iso: string): Date => new Date(`${iso}T00:00:00Z`);

export function currentYear(ctx: RenderContext): number {
  return day(ctx.today).getUTCFullYear();
}

export function range(start: string, end: string, ctx: RenderContext): string {
  return fmtDateRange(day(start), day(end), currentYear(ctx));
}

export function requestKind(
  r: Pick<RequestSummary, 'type' | 'leaveTypeName' | 'isHalfDay' | 'halfDaySession'>,
  showLeaveType = true,
): string {
  return describeKind(r, { showLeaveType });
}

export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

export function link(ctx: RenderContext, path: string): string {
  return `${ctx.appBaseUrl}${path}`;
}

export function requestDetails(r: RequestSummary, ctx: RenderContext): DetailRow[] {
  return [
    { label: 'Employee', value: r.employeeName },
    { label: 'Type', value: requestKind(r) },
    { label: 'Dates', value: range(r.startDate, r.endDate, ctx) },
    { label: 'Working days', value: fmtDays(r.totalDays) },
    ...(r.reason ? [{ label: 'Reason', value: r.reason }] : []),
  ];
}

export function requestWarnings(r: RequestSummary): string[] {
  return [
    ...(r.overBalance ? ['This leave is more than the remaining balance.'] : []),
    ...(r.exceedsWfhLimit ? ['This WFH goes over the monthly WFH limit.'] : []),
  ];
}

/** "Mon 7 Dec – Tue 8 Dec" or "Wed 9 Dec" */
export function segmentDates(s: Pick<PlanSegment, 'startDate' | 'endDate'>): string {
  return s.startDate === s.endDate
    ? fmtDay(day(s.startDate))
    : `${fmtDay(day(s.startDate))} – ${fmtDay(day(s.endDate))}`;
}

export function planDays(p: PlanSummary): number {
  return p.segments.reduce((sum, s) => sum + s.days, 0);
}

/** "Casual leave 2 days · WFH 2 days" */
export function planTotals(
  p: PlanSummary,
  showLeaveType = true,
): { label: string; days: number }[] {
  const totals = new Map<string, number>();
  for (const s of p.segments) {
    const label =
      s.type === 'WFH'
        ? 'WFH'
        : showLeaveType && s.leaveTypeName
          ? `${s.leaveTypeName} leave`
          : 'Leave';
    totals.set(label, (totals.get(label) ?? 0) + s.days);
  }
  return [...totals.entries()].map(([label, days]) => ({ label, days }));
}

export function planWarnings(p: PlanSummary): string[] {
  return [
    ...(p.segments.some((s) => s.overBalance)
      ? ['Some leave in this plan is more than the remaining balance.']
      : []),
    ...(p.segments.some((s) => s.exceedsWfhLimit)
      ? ['Some WFH days in this plan go over the monthly WFH limit.']
      : []),
  ];
}

export function autoApproveLine(p: PlanSummary, ctx: RenderContext): string | null {
  if (!p.autoApproveAt) return null;
  const n = p.autoApproveWorkingDays;
  return `If nobody decides within ${n} working day${n === 1 ? '' : 's'}, this plan is approved automatically on ${fmtDateTime(new Date(p.autoApproveAt), ctx.timeZone)}.`;
}

export function segmentRows(p: PlanSummary, showLeaveType = true): string[][] {
  return p.segments.map((s) => [segmentDates(s), requestKind(s, showLeaveType), fmtDays(s.days)]);
}

export const SEGMENT_COLUMNS = ['Dates', 'Type', 'Days'];
