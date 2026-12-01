import { DEFAULT_SETTINGS } from '../settings/settings.defaults';
import {
  approverRolesFor,
  checkDecision,
  type DecisionActor,
  type Requester,
  requesterGroupFor,
} from './approval-routing';

const routing = DEFAULT_SETTINGS.approvalRouting;
const admin: DecisionActor = { id: 'admin-1', roleName: 'ADMIN', canManageApprovals: true };
const hr: DecisionActor = { id: 'hr-1', roleName: 'HR', canManageApprovals: true };
const employee: DecisionActor = { id: 'emp-1', roleName: 'EMPLOYEE', canManageApprovals: false };

/** Priya: staff account hr-1 linked to her employee account hr-1-emp. */
const priyaEmployeeAccount: Requester = {
  id: 'hr-1-emp',
  group: 'LINKED_HR',
  samePersonIds: ['hr-1-emp', 'hr-1'],
};
/** Aarav: staff account admin-1 linked to his employee account admin-1-emp. */
const aaravEmployeeAccount: Requester = {
  id: 'admin-1-emp',
  group: 'LINKED_ADMIN',
  samePersonIds: ['admin-1-emp', 'admin-1'],
};
const rohan: Requester = { id: 'emp-2', group: 'EMPLOYEE', samePersonIds: ['emp-2'] };

const check = (
  actor: DecisionActor,
  requester: Requester,
  others = 1,
  allowSoleAdminSelfApproval = true,
) =>
  checkDecision({
    routing,
    requester,
    actor,
    otherEligibleApprovers: others,
    allowSoleAdminSelfApproval,
  });

describe('approval routing', () => {
  it('derives the requester group from the linking staff account', () => {
    expect(requesterGroupFor(null)).toBe('EMPLOYEE');
    expect(requesterGroupFor('HR')).toBe('LINKED_HR');
    expect(requesterGroupFor('ADMIN')).toBe('LINKED_ADMIN');
    expect(requesterGroupFor('TEAM_LEAD')).toBe('EMPLOYEE'); // unmapped roles fall back
  });

  it('defaults: employees -> HR or Admin; HR and Admin own accounts -> Admin only', () => {
    expect(approverRolesFor(routing, 'EMPLOYEE')).toEqual(['HR', 'ADMIN']);
    expect(approverRolesFor(routing, 'LINKED_HR')).toEqual(['ADMIN']);
    expect(approverRolesFor(routing, 'LINKED_ADMIN')).toEqual(['ADMIN']);
  });

  it('EMPLOYEE requests: HR or Admin can decide, employees cannot', () => {
    expect(check(hr, rohan).allowed).toBe(true);
    expect(check(admin, rohan).allowed).toBe(true);
    expect(check(employee, rohan).allowed).toBe(false);
  });

  it("LINKED_HR requests (HR's own leave): Admin only", () => {
    const otherHrPerson: Requester = {
      id: 'hr-9-emp',
      group: 'LINKED_HR',
      samePersonIds: ['hr-9-emp', 'hr-9'],
    };
    expect(check(admin, otherHrPerson).allowed).toBe(true);
    expect(check(hr, otherHrPerson)).toMatchObject({
      allowed: false,
      reason: expect.stringMatching(/ADMIN/),
    });
  });

  it('LINKED_ADMIN requests: another Admin; HR only when routing allows it', () => {
    const otherAdmin: DecisionActor = { ...admin, id: 'admin-2' };
    expect(check(otherAdmin, aaravEmployeeAccount).allowed).toBe(true);
    expect(check(hr, aaravEmployeeAccount).allowed).toBe(false);
    expect(
      checkDecision({
        routing: { ...routing, LINKED_ADMIN: ['ADMIN', 'HR'] },
        requester: aaravEmployeeAccount,
        actor: hr,
        otherEligibleApprovers: 1,
        allowSoleAdminSelfApproval: true,
      }).allowed,
    ).toBe(true);
  });

  it('blocks deciding your own request', () => {
    expect(check(hr, { id: 'hr-1', group: 'EMPLOYEE', samePersonIds: ['hr-1'] })).toMatchObject({
      allowed: false,
      reason: 'You cannot decide your own request',
    });
  });

  it('blocks deciding a request from your linked account, in both directions', () => {
    // staff account deciding its employee account's request
    const permissive = { ...routing, LINKED_HR: ['ADMIN', 'HR'] };
    expect(
      checkDecision({
        routing: permissive,
        requester: priyaEmployeeAccount,
        actor: hr,
        otherEligibleApprovers: 1,
        allowSoleAdminSelfApproval: true,
      }),
    ).toMatchObject({
      allowed: false,
      reason: 'You cannot decide a request from your own linked account',
    });
    // employee account (custom role with approvals.manage) deciding its staff account's request
    const linkedApprover: DecisionActor = {
      id: 'hr-1-emp',
      roleName: 'HR',
      canManageApprovals: true,
    };
    const fromStaff: Requester = {
      id: 'hr-1',
      group: 'EMPLOYEE',
      samePersonIds: ['hr-1', 'hr-1-emp'],
    };
    expect(check(linkedApprover, fromStaff).allowed).toBe(false);
  });

  it('sole-Admin fallback: allowed and flagged only with no other approver and the setting on', () => {
    expect(check(admin, aaravEmployeeAccount, 0)).toEqual({ allowed: true, selfApproval: true });
    expect(check(admin, aaravEmployeeAccount, 1).allowed).toBe(false);
    expect(check(admin, aaravEmployeeAccount, 0, false)).toMatchObject({
      allowed: false,
      selfApproval: false,
    });
  });

  it('never lets HR self-approve, even with no other approver', () => {
    const permissive = { ...routing, LINKED_HR: ['ADMIN', 'HR'] };
    expect(
      checkDecision({
        routing: permissive,
        requester: priyaEmployeeAccount,
        actor: hr,
        otherEligibleApprovers: 0,
        allowSoleAdminSelfApproval: true,
      }).allowed,
    ).toBe(false);
  });

  it('requires approvals.manage even for a routed role', () => {
    const noPerm: DecisionActor = { ...hr, canManageApprovals: false };
    expect(check(noPerm, rohan).allowed).toBe(false);
  });
});
