import {
  isPermission,
  PERMISSION_DESCRIPTIONS,
  PERMISSIONS,
  SYSTEM_ROLE_PERMISSIONS,
} from './permissions';

describe('permission list', () => {
  it('has no balances.manage: balances are read-only and adjustments are gone', () => {
    expect(isPermission('balances.manage')).toBe(false);
    expect(PERMISSIONS as readonly string[]).not.toContain('balances.manage');
    expect(Object.keys(PERMISSION_DESCRIPTIONS)).not.toContain('balances.manage');
    for (const permissions of Object.values(SYSTEM_ROLE_PERMISSIONS)) {
      expect(permissions as string[]).not.toContain('balances.manage');
    }
  });

  it('describes every permission it lists', () => {
    expect(Object.keys(PERMISSION_DESCRIPTIONS).sort()).toEqual([...PERMISSIONS].sort());
  });
});
