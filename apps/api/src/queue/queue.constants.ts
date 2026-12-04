/** Queue names. Never use string literals for queues or jobs elsewhere. */
export const QUEUES = {
  EMAIL: 'email',
  NOTIFICATIONS: 'notifications',
  PLANS: 'plans',
  MAINTENANCE: 'maintenance',
  PUSH: 'push',
} as const;
export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

/** Job names, per queue. */
export const JOBS = {
  EMAIL_SEND: 'send',
  ANNOUNCE: 'announce',
  PLAN_AUTO_APPROVE: 'auto-approve',
  PLAN_AUTO_APPROVE_REMINDER: 'auto-approve-reminder',
  SWEEP_OVERDUE_PLANS: 'sweep-overdue-plans',
  REQUEUE_STUCK_EMAILS: 'requeue-stuck-emails',
  PURGE_OLD: 'purge-old',
  PUSH_SEND: 'push-send',
} as const;
export type JobName = (typeof JOBS)[keyof typeof JOBS];

/** Deterministic job ids: adding the same job twice is a no-op, and it can be removed by id. */
export const JOB_IDS = {
  planAutoApprove: (planId: string): string => `plan-auto:${planId}`,
  planReminder: (planId: string): string => `plan-remind:${planId}`,
  email: (emailLogId: string): string => emailLogId,
  announce: (kind: string, entityId: string): string => `announce:${kind}:${entityId}`,
  /** one push per notification row, so a retried caller never sends it twice */
  push: (notificationId: string): string => `push:${notificationId}`,
} as const;

/** Repeatable job schedules (BullMQ job schedulers; upserting them is idempotent). */
export const SCHEDULES = {
  SWEEP_OVERDUE_PLANS_MS: 10 * 60_000,
  REQUEUE_STUCK_EMAILS_MS: 5 * 60_000,
  /** daily at 03:15 in the company time zone */
  PURGE_OLD_CRON: '15 3 * * *',
} as const;

export const EMAIL_QUEUE_DEFAULTS = {
  concurrency: 5,
  attempts: 5,
  /** first retry after 30 s, then 1, 2, 4, 8 min */
  backoffMs: 30_000,
  keepCompleted: 1000,
  keepFailed: 5000,
} as const;

/** Redis pub/sub channels. */
export const CHANNELS = {
  userNotifications: (userId: string): string => `notif:user:${userId}`,
  /** every process reloads its Setting cache when an Admin changes a setting */
  settingsChanged: 'settings:changed',
} as const;
