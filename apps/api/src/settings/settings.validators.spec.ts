import { DEFAULT_SETTINGS, SETTING_KEYS } from './settings.defaults';
import { parseSetting, rolesInRouting } from './settings.validators';

describe('setting validators', () => {
  it.each(SETTING_KEYS)('accepts the default value of %s', (key) => {
    expect(parseSetting(key, DEFAULT_SETTINGS[key])).toEqual({
      ok: true,
      value: DEFAULT_SETTINGS[key],
    });
  });

  it('normalises weekend days (dedupe + sort) and rejects bad input', () => {
    expect(parseSetting('weekendDays', [6, 0, 6])).toEqual({ ok: true, value: [0, 6] });
    expect(parseSetting('weekendDays', [])).toEqual({ ok: true, value: [] });
    expect(parseSetting('weekendDays', [7]).ok).toBe(false);
    expect(parseSetting('weekendDays', [0, 1, 2, 3, 4, 5, 6]).ok).toBe(false);
    expect(parseSetting('weekendDays', 'sat').ok).toBe(false);
  });

  it('validates booleans strictly', () => {
    expect(parseSetting('enforceLeaveBalance', false)).toEqual({ ok: true, value: false });
    expect(parseSetting('enforceLeaveBalance', 'false').ok).toBe(false);
  });

  it('validates maxNegativeBalance in half-day steps', () => {
    expect(parseSetting('maxNegativeBalance', 2.5).ok).toBe(true);
    expect(parseSetting('maxNegativeBalance', 2.3).ok).toBe(false);
    expect(parseSetting('maxNegativeBalance', -1).ok).toBe(false);
  });

  it('allows null (off) or a whole number for wfhMonthlyLimit', () => {
    expect(parseSetting('wfhMonthlyLimit', null)).toEqual({ ok: true, value: null });
    expect(parseSetting('wfhMonthlyLimit', 4)).toEqual({ ok: true, value: 4 });
    expect(parseSetting('wfhMonthlyLimit', 0).ok).toBe(false);
    expect(parseSetting('wfhMonthlyLimit', 2.5).ok).toBe(false);
  });

  it('strips unknown keys from allowHalfDay', () => {
    expect(parseSetting('allowHalfDay', { leave: false, wfh: true, extra: 1 })).toEqual({
      ok: true,
      value: { leave: false, wfh: true },
    });
    expect(parseSetting('allowHalfDay', { leave: true }).ok).toBe(false);
  });

  it('validates approvalRouting per requester group', () => {
    const valid = { EMPLOYEE: ['HR', 'ADMIN'], LINKED_HR: ['ADMIN'], LINKED_ADMIN: ['ADMIN'] };
    expect(parseSetting('approvalRouting', valid)).toEqual({ ok: true, value: valid });
    // every group needs at least one approver role
    expect(parseSetting('approvalRouting', { ...valid, LINKED_HR: [] }).ok).toBe(false);
    expect(parseSetting('approvalRouting', { EMPLOYEE: ['HR'], LINKED_HR: ['ADMIN'] }).ok).toBe(
      false,
    );
    // unknown groups and the old { routes, fallback } shape are rejected
    expect(parseSetting('approvalRouting', { ...valid, HR: ['ADMIN'] }).ok).toBe(false);
    expect(
      parseSetting('approvalRouting', { routes: { EMPLOYEE: ['HR'] }, fallback: ['HR'] }).ok,
    ).toBe(false);
    // duplicates are removed
    expect(parseSetting('approvalRouting', { ...valid, LINKED_ADMIN: ['ADMIN', 'ADMIN'] })).toEqual(
      { ok: true, value: valid },
    );
  });

  it('validates the time zone', () => {
    expect(parseSetting('companyTimezone', 'Asia/Kolkata').ok).toBe(true);
    expect(parseSetting('companyTimezone', 'Mars/Olympus').ok).toBe(false);
  });

  it('defaults match the change request (WFH 2/WARN, carry 0..5 to Casual, presence today only)', () => {
    expect(DEFAULT_SETTINGS).toMatchObject({
      wfhMonthlyLimit: 2,
      wfhLimitMode: 'WARN',
      carryForwardMaxDays: 5,
      carryForwardMinDays: 0,
      carryForwardTargetLeaveType: 'Casual',
      employeePresenceVisibility: 'TODAY_ONLY',
      allowSoleAdminSelfApproval: true,
      pendingAlertDays: 2,
      hotspotThresholdPercent: 30,
    });
  });

  it('validates the WFH limit mode and presence visibility enums', () => {
    for (const mode of ['WARN', 'BLOCK', 'OFF'])
      expect(parseSetting('wfhLimitMode', mode).ok).toBe(true);
    expect(parseSetting('wfhLimitMode', 'warn').ok).toBe(false);
    expect(parseSetting('employeePresenceVisibility', 'TODAY_AND_FUTURE').ok).toBe(true);
    expect(parseSetting('employeePresenceVisibility', 'ALL').ok).toBe(false);
  });

  it('validates carry-forward days (never negative, half-day steps) and the target name', () => {
    expect(parseSetting('carryForwardMaxDays', 5).ok).toBe(true);
    expect(parseSetting('carryForwardMaxDays', 2.5).ok).toBe(true);
    expect(parseSetting('carryForwardMinDays', -1).ok).toBe(false);
    expect(parseSetting('carryForwardMaxDays', 1.2).ok).toBe(false);
    expect(parseSetting('carryForwardTargetLeaveType', '  Casual ')).toEqual({
      ok: true,
      value: 'Casual',
    });
    expect(parseSetting('carryForwardTargetLeaveType', '').ok).toBe(false);
  });

  it('validates dashboard thresholds as whole numbers in range', () => {
    expect(parseSetting('pendingAlertDays', 0).ok).toBe(true);
    expect(parseSetting('pendingAlertDays', 1.5).ok).toBe(false);
    expect(parseSetting('hotspotThresholdPercent', 100).ok).toBe(true);
    expect(parseSetting('hotspotThresholdPercent', 0).ok).toBe(false);
    expect(parseSetting('hotspotThresholdPercent', 101).ok).toBe(false);
  });

  it('lists every role referenced by routing', () => {
    expect([...rolesInRouting(DEFAULT_SETTINGS.approvalRouting)].sort()).toEqual(['ADMIN', 'HR']);
  });

  describe('attendance and password settings', () => {
    it('validates the start date as a real calendar date', () => {
      expect(parseSetting('attendanceStartDate', '2026-12-01')).toEqual({
        ok: true,
        value: '2026-12-01',
      });
      for (const bad of ['2026-02-30', '01/12/2026', '2026-12-1', '', 20261201, null]) {
        expect(parseSetting('attendanceStartDate', bad).ok).toBe(false);
      }
    });

    it('bounds the minutes and day counts', () => {
      expect(parseSetting('attendanceRequiredMinutes', 480).ok).toBe(true);
      expect(parseSetting('attendanceRequiredMinutes', 10).ok).toBe(false);
      expect(parseSetting('attendanceRequiredMinutes', 1441).ok).toBe(false);
      expect(parseSetting('attendanceRequiredMinutes', 480.5).ok).toBe(false);
      expect(parseSetting('attendanceToleranceMinutes', 0).ok).toBe(true);
      expect(parseSetting('attendanceToleranceMinutes', -1).ok).toBe(false);
      expect(parseSetting('attendanceLocationRetentionDays', 0).ok).toBe(false);
      expect(parseSetting('passwordResetTokenMinutes', 4).ok).toBe(false);
      expect(parseSetting('passwordResetTokenMinutes', 30).ok).toBe(true);
    });

    it('only knows the three location policies', () => {
      for (const policy of ['FLAG', 'REQUIRE', 'OFF']) {
        expect(parseSetting('attendanceLocationPolicy', policy).ok).toBe(true);
      }
      expect(parseSetting('attendanceLocationPolicy', 'flag').ok).toBe(false);
      expect(parseSetting('attendanceLocationPolicy', 'ALWAYS').ok).toBe(false);
    });

    it("never allows a minimum password length weaker than 8 or beyond bcrypt's 72", () => {
      expect(parseSetting('passwordMinLength', 8).ok).toBe(true);
      expect(parseSetting('passwordMinLength', 72).ok).toBe(true);
      expect(parseSetting('passwordMinLength', 7).ok).toBe(false);
      expect(parseSetting('passwordMinLength', 73).ok).toBe(false);
    });
  });
});
