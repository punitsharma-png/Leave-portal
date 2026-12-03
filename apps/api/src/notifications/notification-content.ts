/**
 * Pure text for in-app notifications: title, message and deep link per event and audience.
 * No database access; the recorder and the fan-out processor load the facts.
 */
import type { HalfDaySession, RequestType } from '@prisma/client';
import { describeKind, fmtDateRange, fmtDays, kindNoun } from '../common/format';
import { EVENTS, type EventName } from '../events/event-names';

export interface RequestFacts {
  id: string;
  type: RequestType;
  leaveTypeName: string | null;
  isHalfDay: boolean;
  halfDaySession: HalfDaySession | null;
  startDate: Date;
  endDate: Date;
  totalDays: number;
  employeeName: string;
}

export interface NotificationText {
  type: EventName;
  title: string;
  message: string;
  link: string;
}

/** Deep links use the web app's own URL filters. */
export const LINKS = {
  approvalsRequest: (status: string, requestId: string): string =>
    `/approvals?status=${status}&id=${encodeURIComponent(requestId)}`,
  approvalsCompOff: (compOffId: string): string =>
    `/approvals?section=comp-off&id=${encodeURIComponent(compOffId)}`,
  myRequests: (): string => '/apply',
  myCompOff: (): string => '/apply?tab=comp-off',
  presence: (): string => '/presence',
} as const;

function what(f: RequestFacts, currentYear: number, showLeaveType = true): string {
  return `${describeKind(f, { showLeaveType })}, ${fmtDateRange(f.startDate, f.endDate, currentYear)}`;
}

export function requestSubmittedText(f: RequestFacts, currentYear: number): NotificationText {
  return {
    type: EVENTS.REQUEST_SUBMITTED,
    title: f.type === 'WFH' ? 'New WFH request' : 'New leave request',
    message: `${f.employeeName}: ${what(f, currentYear)} (${fmtDays(f.totalDays)})`,
    link: LINKS.approvalsRequest('PENDING', f.id),
  };
}

export function requestApprovedText(
  f: RequestFacts,
  approverName: string | null,
  currentYear: number,
): NotificationText {
  return {
    type: EVENTS.REQUEST_APPROVED,
    title: `${kindNoun(f.type)} approved`,
    message: `Your ${what(f, currentYear)} was approved${approverName ? ` by ${approverName}` : ''}.`,
    link: LINKS.myRequests(),
  };
}

export function requestRejectedText(
  f: RequestFacts,
  approverName: string,
  comment: string | null,
  currentYear: number,
): NotificationText {
  return {
    type: EVENTS.REQUEST_REJECTED,
    title: `${kindNoun(f.type)} rejected`,
    message: `Your ${what(f, currentYear)} was rejected by ${approverName}${comment ? `: "${comment}"` : '.'}`,
    link: LINKS.myRequests(),
  };
}

/** To approvers: the employee withdrew a pending request, or an approver reversed an approved one. */
export function requestCancelledForApproversText(
  f: RequestFacts,
  actorName: string,
  byRequester: boolean,
  currentYear: number,
): NotificationText {
  return {
    type: EVENTS.REQUEST_CANCELLED,
    title: 'Request cancelled',
    message: byRequester
      ? `${f.employeeName} cancelled their ${what(f, currentYear)}.`
      : `${actorName} cancelled ${f.employeeName}'s approved ${what(f, currentYear)}.`,
    link: LINKS.approvalsRequest('CANCELLED', f.id),
  };
}

/** To the requester when an approver reverses their approved request. */
export function requestReversedForRequesterText(
  f: RequestFacts,
  actorName: string,
  comment: string | null,
  currentYear: number,
): NotificationText {
  return {
    type: EVENTS.REQUEST_CANCELLED,
    title: f.type === 'WFH' ? 'Approved WFH cancelled' : 'Approved leave cancelled',
    message: `${actorName} cancelled your approved ${what(f, currentYear)}${comment ? `: "${comment}"` : '.'}`,
    link: LINKS.myRequests(),
  };
}

/** Company-wide: never the reason; the leave type only when the setting allows it. */
export function announcementText(
  f: RequestFacts,
  showLeaveType: boolean,
  currentYear: number,
): NotificationText {
  const range = fmtDateRange(f.startDate, f.endDate, currentYear);
  const half = f.isHalfDay
    ? f.halfDaySession === 'SECOND_HALF'
      ? ' (second half)'
      : ' (first half)'
    : '';
  const status =
    f.type === 'WFH'
      ? 'working from home'
      : showLeaveType && f.leaveTypeName
        ? `on ${f.leaveTypeName.toLowerCase()} leave`
        : 'on leave';
  return {
    type: EVENTS.REQUEST_APPROVED,
    title: `${f.employeeName} is ${f.type === 'WFH' ? 'WFH' : 'on leave'}`,
    message: `${f.employeeName} is ${status}${half}: ${range}.`,
    link: LINKS.presence(),
  };
}

// ------------------------------------------------------------------ planned leave

export interface PlanFacts {
  id: string;
  employeeName: string;
  startDate: Date;
  endDate: Date;
  /** "Casual leave 2 days, WFH 2 days" */
  totals: string;
  autoApproveAt: Date | null;
}

export const PLAN_LINKS = {
  approvals: (status: string, planId: string): string =>
    `/approvals?status=${status}&type=PLAN&plan=${encodeURIComponent(planId)}`,
  myPlans: (): string => '/apply?tab=plan',
} as const;

const planRange = (p: PlanFacts, year: number) => fmtDateRange(p.startDate, p.endDate, year);

export function planSubmittedText(p: PlanFacts, year: number): NotificationText {
  return {
    type: EVENTS.PLAN_SUBMITTED,
    title: 'New planned leave',
    message: `${p.employeeName}: ${planRange(p, year)} · ${p.totals}`,
    link: PLAN_LINKS.approvals('PENDING', p.id),
  };
}

export function planApprovedText(
  p: PlanFacts,
  approverName: string | null,
  year: number,
): NotificationText {
  return {
    type: EVENTS.PLAN_APPROVED,
    title: 'Planned leave approved',
    message: `Your plan for ${planRange(p, year)} was approved${approverName ? ` by ${approverName}` : ''}.`,
    link: PLAN_LINKS.myPlans(),
  };
}

export function planAutoApprovedText(
  p: PlanFacts,
  workingDays: number,
  forApprovers: boolean,
  year: number,
): NotificationText {
  const days = `${workingDays} working day${workingDays === 1 ? '' : 's'}`;
  return {
    type: EVENTS.PLAN_AUTO_APPROVED,
    title: 'Planned leave approved automatically',
    message: forApprovers
      ? `${p.employeeName}'s plan for ${planRange(p, year)} was not decided within ${days} and was approved automatically.`
      : `Your plan for ${planRange(p, year)} was approved automatically because nobody decided it within ${days}.`,
    link: forApprovers ? PLAN_LINKS.approvals('APPROVED', p.id) : PLAN_LINKS.myPlans(),
  };
}

export function planRejectedText(
  p: PlanFacts,
  approverName: string,
  comment: string | null,
  year: number,
): NotificationText {
  return {
    type: EVENTS.PLAN_REJECTED,
    title: 'Planned leave rejected',
    message: `Your plan for ${planRange(p, year)} was rejected by ${approverName}${comment ? `: "${comment}"` : '.'}`,
    link: PLAN_LINKS.myPlans(),
  };
}

export function compOffSubmittedText(
  employeeName: string,
  workDate: Date,
  currentYear: number,
  compOffId: string,
): NotificationText {
  return {
    type: EVENTS.COMPOFF_SUBMITTED,
    title: 'Comp-off request',
    message: `${employeeName} has a comp-off request for work on ${fmtDateRange(workDate, workDate, currentYear)}`,
    link: LINKS.approvalsCompOff(compOffId),
  };
}

/** To the employee: the claim was approved and the days are on their balance. */
export function compOffApprovedText(
  approverName: string | null,
  workDate: Date,
  days: number,
  currentYear: number,
): NotificationText {
  const date = fmtDateRange(workDate, workDate, currentYear);
  return {
    type: EVENTS.COMPOFF_APPROVED,
    title: 'Comp-off approved',
    message: `Your comp-off for work on ${date} was approved${approverName ? ` by ${approverName}` : ''}. ${fmtDays(days)} added to your leave balance.`,
    link: LINKS.myCompOff(),
  };
}

/** To the employee, with the approver's reason. */
export function compOffRejectedText(
  approverName: string,
  workDate: Date,
  note: string | null,
  currentYear: number,
): NotificationText {
  const date = fmtDateRange(workDate, workDate, currentYear);
  return {
    type: EVENTS.COMPOFF_REJECTED,
    title: 'Comp-off rejected',
    message: `Your comp-off for work on ${date} was rejected by ${approverName}${note ? `: "${note}"` : '.'}`,
    link: LINKS.myCompOff(),
  };
}

export function planCancelledText(
  p: PlanFacts,
  actorName: string,
  byRequester: boolean,
  year: number,
): NotificationText {
  return {
    type: EVENTS.PLAN_CANCELLED,
    title: 'Planned leave cancelled',
    message: byRequester
      ? `${p.employeeName} cancelled their plan for ${planRange(p, year)}.`
      : `${actorName} cancelled ${p.employeeName}'s approved plan for ${planRange(p, year)}.`,
    link: PLAN_LINKS.approvals('CANCELLED', p.id),
  };
}

export function planReversedForRequesterText(
  p: PlanFacts,
  actorName: string,
  comment: string | null,
  year: number,
): NotificationText {
  return {
    type: EVENTS.PLAN_CANCELLED,
    title: 'Approved plan cancelled',
    message: `${actorName} cancelled your approved plan for ${planRange(p, year)}${comment ? `: "${comment}"` : '.'}`,
    link: PLAN_LINKS.myPlans(),
  };
}

export function planReminderText(p: PlanFacts, when: string, year: number): NotificationText {
  return {
    type: EVENTS.PLAN_AUTO_APPROVAL_REMINDER,
    title: 'Plan approves automatically soon',
    message: `${p.employeeName}'s plan for ${planRange(p, year)} is approved automatically on ${when} unless you decide it.`,
    link: PLAN_LINKS.approvals('PENDING', p.id),
  };
}

export function planSkippedText(p: PlanFacts, reason: string, year: number): NotificationText {
  return {
    type: EVENTS.PLAN_AUTO_APPROVAL_SKIPPED,
    title: 'Auto-approval skipped: needs review',
    message: `${p.employeeName}'s plan for ${planRange(p, year)} was not approved automatically: ${reason}`,
    link: PLAN_LINKS.approvals('PENDING', p.id),
  };
}
