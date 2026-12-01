import { type Permission, SYSTEM_ROLE_PERMISSIONS } from '../common/permissions';
import { parseIsoDate } from '../common/dates';
import { monthlyTotals, monthsBetween } from './trend';
import { canSeeOthersOn, hiddenMessage } from './visibility';

const TODAY = '2026-11-27';
const EMPLOYEE: Permission[] = SYSTEM_ROLE_PERMISSIONS.EMPLOYEE;
const HR: Permission[] = SYSTEM_ROLE_PERMISSIONS.HR;
const ADMIN: Permission[] = SYSTEM_ROLE_PERMISSIONS.ADMIN;

describe('presence visibility', () => {
  it.each([
    // viewer, date, setting, visible
    ['employee', EMPLOYEE, '2026-11-27', 'TODAY_ONLY', true],
    ['employee', EMPLOYEE, '2026-11-26', 'TODAY_ONLY', false], // past: never
    ['employee', EMPLOYEE, '2026-11-26', 'TODAY_AND_FUTURE', false],
    ['employee', EMPLOYEE, '2026-11-30', 'TODAY_ONLY', false], // future: by setting
    ['employee', EMPLOYEE, '2026-11-30', 'TODAY_AND_FUTURE', true],
    ['HR', HR, '2025-01-15', 'TODAY_ONLY', true],
    ['HR', HR, '2027-03-01', 'TODAY_ONLY', true],
    ['Admin', ADMIN, '2025-01-15', 'TODAY_ONLY', true],
  ] as const)('%s on %s with %s -> %s', (_who, perms, date, setting, visible) => {
    expect(canSeeOthersOn(date, TODAY, perms, setting)).toBe(visible);
  });

  it('explains hidden dates', () => {
    expect(hiddenMessage('TODAY_ONLY')).toBe("Colleagues' availability is visible for today only.");
    expect(hiddenMessage('TODAY_AND_FUTURE')).toMatch(/today and future/);
  });
});

describe('absence trend', () => {
  const d = parseIsoDate;
  const rules = { weekendDays: [0, 6], holidays: new Set(['2026-12-25']) };

  it('lists months across a year boundary', () => {
    expect(monthsBetween('2026-11', '2027-02')).toEqual([
      '2026-11',
      '2026-12',
      '2027-01',
      '2027-02',
    ]);
    expect(monthsBetween('2026-05', '2026-05')).toEqual(['2026-05']);
  });

  it('splits a request across months by working day, half days as 0.5', () => {
    const months = monthlyTotals(
      [
        // Mon 30 Nov - Wed 2 Dec: 1 day in November, 2 in December
        {
          type: 'LEAVE',
          leaveType: 'Casual',
          startDate: d('2026-11-30'),
          endDate: d('2026-12-02'),
          isHalfDay: false,
        },
        {
          type: 'WFH',
          leaveType: null,
          startDate: d('2026-12-03'),
          endDate: d('2026-12-03'),
          isHalfDay: true,
        },
        // Christmas and the weekend are not counted
        {
          type: 'LEAVE',
          leaveType: 'Unpaid',
          startDate: d('2026-12-24'),
          endDate: d('2026-12-28'),
          isHalfDay: false,
        },
        // outside the range: ignored
        {
          type: 'LEAVE',
          leaveType: 'Sick',
          startDate: d('2027-01-04'),
          endDate: d('2027-01-04'),
          isHalfDay: false,
        },
      ],
      rules,
      ['2026-11', '2026-12'],
      ['Sick', 'Casual', 'Unpaid', 'WFH'],
    );
    expect(months).toEqual([
      { month: '2026-11', values: { Sick: 0, Casual: 1, Unpaid: 0, WFH: 0 } },
      { month: '2026-12', values: { Sick: 0, Casual: 2, Unpaid: 2, WFH: 0.5 } },
    ]);
  });
});
