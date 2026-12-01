import { type CarrySource, computeCarry, rolloverMarkerKey } from './rollover';

const src = (
  leaveType: string,
  allocated: number,
  used: number,
  extra: Partial<CarrySource> = {},
) => ({
  leaveType,
  carryForward: true,
  allocated,
  carriedForward: 0,
  used,
  pending: 0,
  ...extra,
});

describe('carry forward', () => {
  it('sums unused days over carry-forward types and caps at the maximum (5)', () => {
    const r = computeCarry([src('Sick', 10, 4), src('Casual', 10, 3)], 0, 5);
    expect(r.unusedByType).toEqual([
      { leaveType: 'Sick', unused: 6 },
      { leaveType: 'Casual', unused: 7 },
    ]);
    expect(r).toMatchObject({ unused: 13, carried: 5, lapsed: 8 });
  });

  it('carries everything when under the cap', () => {
    expect(computeCarry([src('Sick', 10, 9), src('Casual', 10, 8.5)], 0, 5)).toMatchObject({
      unused: 2.5,
      carried: 2.5,
      lapsed: 0,
    });
  });

  it('never goes negative: an overdrawn type counts as 0 unused', () => {
    const r = computeCarry([src('Sick', 10, 12), src('Casual', 10, 9)], 0, 5);
    expect(r.unusedByType).toEqual([
      { leaveType: 'Sick', unused: 0 },
      { leaveType: 'Casual', unused: 1 },
    ]);
    expect(r).toMatchObject({ unused: 1, carried: 1, lapsed: 0 });
  });

  it('counts pending days as taken and includes days carried in from last year', () => {
    const r = computeCarry(
      [src('Casual', 10, 2, { pending: 3, carriedForward: 4 }), src('Sick', 10, 10)],
      0,
      5,
    );
    expect(r).toMatchObject({ unused: 9, carried: 5, lapsed: 4 });
  });

  it('applies the minimum (floor) and never a negative floor', () => {
    expect(computeCarry([src('Casual', 10, 10)], 2, 5)).toMatchObject({ carried: 2, lapsed: 0 });
    expect(computeCarry([src('Casual', 10, 10)], -3, 5)).toMatchObject({ carried: 0 });
  });

  it('ignores types that do not carry forward', () => {
    const r = computeCarry(
      [src('Casual', 10, 6), src('Special', 10, 0, { carryForward: false })],
      0,
      5,
    );
    expect(r).toMatchObject({ unused: 4, carried: 4 });
    expect(r.unusedByType).toHaveLength(1);
  });

  it('a cap of 0 carries nothing', () => {
    expect(computeCarry([src('Casual', 10, 0)], 0, 0)).toMatchObject({ carried: 0, lapsed: 10 });
  });

  it('records completion under a per-year key', () => {
    expect(rolloverMarkerKey(2026)).toBe('rolloverDone:2026');
  });
});
