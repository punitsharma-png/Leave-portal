import { proRatedAllocation } from './pro-rata';

describe('proRatedAllocation', () => {
  it('returns full defaultDays when disabled or joined in an earlier year', () => {
    expect(proRatedAllocation(10, new Date('2026-07-01T00:00:00Z'), 2026, false)).toBe(10);
    expect(proRatedAllocation(10, new Date('2025-07-01T00:00:00Z'), 2026, true)).toBe(10);
    expect(proRatedAllocation(10, null, 2026, true)).toBe(10);
  });

  it('pro-rates to 0.5-day steps based on joining month and day', () => {
    // Jan 1 -> 12 months -> 10
    expect(proRatedAllocation(10, new Date('2026-01-01T00:00:00Z'), 2026, true)).toBe(10);
    // Jul 1 -> 6 months -> 5
    expect(proRatedAllocation(10, new Date('2026-07-01T00:00:00Z'), 2026, true)).toBe(5);
    // Jul 20 -> starts Aug (5 months) -> 5/12 * 10 = 4.166 -> 4
    expect(proRatedAllocation(10, new Date('2026-07-20T00:00:00Z'), 2026, true)).toBe(4);
    // Dec 20 -> 0 months -> 0
    expect(proRatedAllocation(10, new Date('2026-12-20T00:00:00Z'), 2026, true)).toBe(0);
    // Future year -> 0
    expect(proRatedAllocation(10, new Date('2027-01-01T00:00:00Z'), 2026, true)).toBe(0);
  });
});
