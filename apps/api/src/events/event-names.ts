/**
 * Domain event names. Requests, approvals and plans only emit these (after their transaction
 * commits); notifications and mail listen. Never use the string literals directly.
 */
export const EVENTS = {
  REQUEST_SUBMITTED: 'request.submitted',
  REQUEST_APPROVED: 'request.approved',
  REQUEST_REJECTED: 'request.rejected',
  REQUEST_CANCELLED: 'request.cancelled',
  PLAN_SUBMITTED: 'plan.submitted',
  PLAN_APPROVED: 'plan.approved',
  PLAN_AUTO_APPROVED: 'plan.auto_approved',
  PLAN_REJECTED: 'plan.rejected',
  PLAN_CANCELLED: 'plan.cancelled',
  PLAN_AUTO_APPROVAL_REMINDER: 'plan.auto_approval_reminder',
  PLAN_AUTO_APPROVAL_SKIPPED: 'plan.auto_approval_skipped',
  COMPOFF_SUBMITTED: 'compoff.submitted',
  COMPOFF_APPROVED: 'compoff.approved',
  COMPOFF_REJECTED: 'compoff.rejected',
} as const;

export type EventName = (typeof EVENTS)[keyof typeof EVENTS];
export const EVENT_NAMES: readonly EventName[] = Object.values(EVENTS);
