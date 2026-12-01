import { type ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { type Permission, SYSTEM_ROLE_PERMISSIONS } from '../../common/permissions';
import type { AuthUser } from '../auth.types';
import { PermissionsGuard } from './permissions.guard';

function contextFor(permissions: Permission[]): ExecutionContext {
  const user: AuthUser = {
    id: 'u1',
    empCode: 'E1',
    name: 'Test',
    email: 't@acme.test',
    department: null,
    designation: null,
    role: { id: 1, name: 'X', isSystem: false },
    permissions,
    mustChangePassword: false,
  };
  return {
    getHandler: () => () => undefined,
    getClass: () => class {},
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

function guardRequiring(required: Permission[] | undefined): PermissionsGuard {
  const reflector = new Reflector();
  jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(required);
  return new PermissionsGuard(reflector);
}

describe('PermissionsGuard', () => {
  it('allows routes without @RequirePermissions', () => {
    expect(guardRequiring(undefined).canActivate(contextFor([]))).toBe(true);
  });

  it('allows a user holding every required permission', () => {
    const guard = guardRequiring(['approvals.manage', 'holidays.manage']);
    expect(guard.canActivate(contextFor(SYSTEM_ROLE_PERMISSIONS.HR))).toBe(true);
  });

  it('rejects a user missing any required permission', () => {
    const guard = guardRequiring(['approvals.manage']);
    expect(() => guard.canActivate(contextFor(SYSTEM_ROLE_PERMISSIONS.EMPLOYEE))).toThrow(
      ForbiddenException,
    );
  });

  it('works for custom roles purely from their permission list', () => {
    const guard = guardRequiring(['approvals.manage']);
    expect(guard.canActivate(contextFor(['dashboard.view', 'approvals.manage']))).toBe(true);
  });

  describe('@RequireAnyPermission', () => {
    function guardWith(
      all: Permission[] | undefined,
      any: Permission[] | undefined,
    ): PermissionsGuard {
      const reflector = new Reflector();
      jest
        .spyOn(reflector, 'getAllAndOverride')
        .mockImplementation((key: unknown) => (key === 'requiredAnyPermissions' ? any : all));
      return new PermissionsGuard(reflector);
    }

    it('passes with any one of the listed permissions', () => {
      const guard = guardWith(undefined, ['users.manage', 'holidays.manage']);
      expect(guard.canActivate(contextFor(SYSTEM_ROLE_PERMISSIONS.HR))).toBe(true); // HR: holidays.manage
    });

    it('rejects when none of them is held', () => {
      const guard = guardWith(undefined, ['users.manage', 'balances.manage']);
      expect(() => guard.canActivate(contextFor(SYSTEM_ROLE_PERMISSIONS.EMPLOYEE))).toThrow(
        ForbiddenException,
      );
    });

    it('still enforces ALL-permissions alongside it', () => {
      const guard = guardWith(['settings.manage'], ['holidays.manage']);
      expect(() => guard.canActivate(contextFor(SYSTEM_ROLE_PERMISSIONS.HR))).toThrow(
        ForbiddenException,
      );
    });
  });

  describe('system role matrix', () => {
    const cases: [keyof typeof SYSTEM_ROLE_PERMISSIONS, Permission, boolean][] = [
      ['EMPLOYEE', 'leave.apply', true],
      ['EMPLOYEE', 'request.view_own', true],
      ['EMPLOYEE', 'approvals.manage', false],
      ['EMPLOYEE', 'settings.manage', false],
      ['EMPLOYEE', 'dashboard.insights', false],
      ['EMPLOYEE', 'presence.view_history', false],
      ['EMPLOYEE', 'attendance.mark', true],
      ['EMPLOYEE', 'attendance.view_all', false],
      // Only employees apply: HR and Admin use a linked employee account for their own leave.
      ['HR', 'leave.apply', false],
      ['HR', 'dashboard.insights', true],
      ['HR', 'presence.view_history', true],
      ['HR', 'approvals.manage', true],
      ['HR', 'holidays.manage', true],
      ['HR', 'balances.manage', false],
      ['HR', 'users.manage', false],
      ['HR', 'roles.manage', false],
      ['HR', 'settings.manage', false],
      // Staff see everyone's attendance but never check in themselves (their linked employee account does).
      ['HR', 'attendance.view_all', true],
      ['HR', 'attendance.mark', false],
      ['ADMIN', 'leave.apply', false],
      ['ADMIN', 'dashboard.insights', true],
      ['ADMIN', 'presence.view_history', true],
      ['ADMIN', 'balances.manage', true],
      ['ADMIN', 'users.manage', true],
      ['ADMIN', 'roles.manage', true],
      ['ADMIN', 'settings.manage', true],
      ['ADMIN', 'attendance.view_all', true],
      ['ADMIN', 'attendance.mark', false],
    ];
    it.each(cases)('%s -> %s = %s', (role, permission, allowed) => {
      const guard = guardRequiring([permission]);
      const run = (): boolean => guard.canActivate(contextFor(SYSTEM_ROLE_PERMISSIONS[role]));
      if (allowed) expect(run()).toBe(true);
      else expect(run).toThrow(ForbiddenException);
    });
  });
});
