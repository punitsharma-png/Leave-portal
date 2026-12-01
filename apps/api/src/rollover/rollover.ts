/** Pure year-end carry-forward rules (no database access). */

export interface CarrySource {
  leaveType: string;
  /** only types with carryForward = true contribute */
  carryForward: boolean;
  allocated: number;
  carriedForward: number;
  used: number;
  pending: number;
}

export interface CarryResult {
  /** per contributing type: max(0, allocated + carriedForward - used - pending) */
  unusedByType: { leaveType: string; unused: number }[];
  unused: number;
  /** clamp(unused, min, max) */
  carried: number;
  /** unused days above the cap, lost */
  lapsed: number;
}

/** Rounds to the 0.5-day grid balances use, so floating-point sums never leak into storage. */
const halfDays = (n: number): number => Math.round(n * 2) / 2;

/**
 * unused = sum over carry-forward types of max(0, allocated + carriedForward - used - pending);
 * carried = clamp(unused, min, max); the rest lapses. `min` is never negative.
 */
export function computeCarry(
  sources: readonly CarrySource[],
  min: number,
  max: number,
): CarryResult {
  const floor = Math.max(0, min);
  const unusedByType = sources
    .filter((s) => s.carryForward)
    .map((s) => ({
      leaveType: s.leaveType,
      unused: halfDays(Math.max(0, s.allocated + s.carriedForward - s.used - s.pending)),
    }));
  const unused = halfDays(unusedByType.reduce((t, s) => t + s.unused, 0));
  const carried = Math.min(Math.max(unused, floor), Math.max(floor, max));
  return { unusedByType, unused, carried, lapsed: halfDays(Math.max(0, unused - carried)) };
}

/** Setting-table key that records a completed rollover out of `fromYear`. */
export const rolloverMarkerKey = (fromYear: number): string => `rolloverDone:${fromYear}`;
