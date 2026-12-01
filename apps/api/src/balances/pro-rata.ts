/**
 * Pure pro-rata leave allocation helper for mid-year joiners.
 * Rounds to 0.5-day steps to match LeaveBalance precision.
 */
export function proRatedAllocation(
  defaultDays: number,
  joiningDate: Date | null | undefined,
  year: number,
  enabled: boolean,
): number {
  if (!enabled || !joiningDate || defaultDays <= 0) return defaultDays;
  const joinYear = joiningDate.getUTCFullYear();
  if (joinYear < year) return defaultDays;
  if (joinYear > year) return 0;

  // Joining on or before the 15th counts the joining month; after the 15th counts from next month.
  const joinMonth = joiningDate.getUTCMonth(); // 0..11
  const startMonth = joiningDate.getUTCDate() <= 15 ? joinMonth : joinMonth + 1;
  const monthsRemaining = Math.max(0, 12 - startMonth);
  const raw = (monthsRemaining / 12) * defaultDays;
  return Math.round(raw * 2) / 2;
}
