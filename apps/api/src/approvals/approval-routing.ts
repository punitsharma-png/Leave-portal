import { SYSTEM_ROLES } from '../common/permissions';
import type { ApprovalRouting, RequesterGroup } from '../settings/settings.defaults';

/** Roles allowed to decide requests from a requester group. */
export function approverRolesFor(routing: ApprovalRouting, group: RequesterGroup): string[] {
  return routing[group];
}

/**
 * The routing group of a requester, from the staff account that links to it (if any).
 * Linked from HR -> LINKED_HR, from Admin -> LINKED_ADMIN; any other role has no mapping and
 * falls back to EMPLOYEE.
 */
export function requesterGroupFor(linkedFromRoleName: string | null): RequesterGroup {
  if (linkedFromRoleName === SYSTEM_ROLES.HR) return 'LINKED_HR';
  if (linkedFromRoleName === SYSTEM_ROLES.ADMIN) return 'LINKED_ADMIN';
  return 'EMPLOYEE';
}

/** Who filed a request, as routing sees it. */
export interface Requester {
  id: string;
  group: RequesterGroup;
  /**
   * Every account of the same person: the requester itself, the account it links to and the
   * staff account that links to it. Nobody may decide a request from one of their own accounts.
   */
  samePersonIds: string[];
  /** Direct reporting manager user ID, if assigned. */
  managerId?: string | null;
}

export interface DecisionActor {
  id: string;
  roleName: string;
  canManageApprovals: boolean;
}

export interface DecisionCheck {
  allowed: boolean;
  /** the sole-Admin fallback: deciding one's own request because nobody else can */
  selfApproval: boolean;
  reason?: string;
}

/**
 * Who may decide a request:
 *  - must hold approvals.manage and have a role routed for the requester's group;
 *  - never a request from one of their own accounts (own or linked, either direction), EXCEPT
 *    an Admin when no other eligible approver exists and allowSoleAdminSelfApproval is on;
 *    that decision is flagged and audit-logged as "self-approved, no other approver".
 *
 * @param otherEligibleApprovers eligible approvers who are not the requester's person
 */
export function checkDecision(input: {
  routing: ApprovalRouting;
  requester: Requester;
  actor: DecisionActor;
  otherEligibleApprovers: number;
  allowSoleAdminSelfApproval: boolean;
}): DecisionCheck {
  const { routing, requester, actor } = input;
  if (!actor.canManageApprovals) {
    return {
      allowed: false,
      selfApproval: false,
      reason: 'You do not have permission to decide requests',
    };
  }
  const approverRoles = approverRolesFor(routing, requester.group);

  if (requester.samePersonIds.includes(actor.id)) {
    const soleAdminFallback =
      input.allowSoleAdminSelfApproval &&
      actor.roleName === SYSTEM_ROLES.ADMIN &&
      approverRoles.includes(SYSTEM_ROLES.ADMIN) &&
      input.otherEligibleApprovers === 0;
    if (soleAdminFallback) return { allowed: true, selfApproval: true };
    return {
      allowed: false,
      selfApproval: false,
      reason:
        actor.id === requester.id
          ? 'You cannot decide your own request'
          : 'You cannot decide a request from your own linked account',
    };
  }
  if (requester.managerId && requester.managerId === actor.id) {
    return { allowed: true, selfApproval: false };
  }
  if (!approverRoles.includes(actor.roleName)) {
    return {
      allowed: false,
      selfApproval: false,
      reason: `Requests from ${GROUP_LABELS[requester.group]} can only be decided by ${approverRoles.join(' or ')}`,
    };
  }
  return { allowed: true, selfApproval: false };
}

export const GROUP_LABELS: Record<RequesterGroup, string> = {
  EMPLOYEE: 'employees',
  LINKED_HR: "HR staff's own accounts",
  LINKED_ADMIN: "Admins' own accounts",
};
