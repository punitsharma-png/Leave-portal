import { BadRequestException } from '@nestjs/common';
import { assertAllowedFor } from './roles.service';

describe('role permission rules', () => {
  it.each(['HR', 'ADMIN'])('refuses to grant leave.apply to the %s system role', (name) => {
    expect(() => assertAllowedFor(name, ['dashboard.view', 'leave.apply'])).toThrow(
      BadRequestException,
    );
    expect(() => assertAllowedFor(name, ['dashboard.view', 'leave.apply'])).toThrow(
      /linked employee account/,
    );
  });

  it.each(['HR', 'ADMIN'])('refuses to grant attendance.mark to the %s system role', (name) => {
    expect(() => assertAllowedFor(name, ['attendance.mark'])).toThrow(BadRequestException);
    expect(() => assertAllowedFor(name, ['attendance.view_all'])).not.toThrow();
  });

  it('allows the staff roles every other permission', () => {
    expect(() =>
      assertAllowedFor('ADMIN', ['dashboard.insights', 'settings.manage']),
    ).not.toThrow();
  });

  it('allows leave.apply on EMPLOYEE and custom roles', () => {
    expect(() => assertAllowedFor('EMPLOYEE', ['leave.apply'])).not.toThrow();
    expect(() => assertAllowedFor('TEAM_LEAD', ['leave.apply', 'approvals.manage'])).not.toThrow();
  });
});
