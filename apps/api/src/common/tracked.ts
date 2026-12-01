import type { Prisma } from '@prisma/client';
import { TRACKED_PERMISSION } from './permissions';

/**
 * Tracked employees: active users whose role applies for leave. Only they count in headcount,
 * presence and "In office", and only they hold balances. HR/Admin staff accounts are excluded,
 * so a person with a staff account and a linked employee account is counted once.
 */
export const TRACKED_USER = {
  isActive: true,
  role: { permissions: { has: TRACKED_PERMISSION } },
} satisfies Prisma.UserWhereInput;

export function roleIsTracked(permissions: readonly string[]): boolean {
  return permissions.includes(TRACKED_PERMISSION);
}
