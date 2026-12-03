import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { Db } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { SYSTEM_ROLES } from '../common/permissions';
import { PrismaService } from '../prisma/prisma.service';
import { REQUESTER_GROUPS, type RequesterGroup } from '../settings/settings.defaults';
import { SettingsService } from '../settings/settings.service';
import {
  approverRolesFor,
  checkDecision,
  type DecisionCheck,
  type Requester,
  requesterGroupFor,
} from './approval-routing';

/** Prisma filter for requesters (users) in a routing group. */
export function groupUserWhere(group: RequesterGroup): Prisma.UserWhereInput {
  switch (group) {
    case 'LINKED_HR':
      return { linkedFrom: { is: { role: { name: SYSTEM_ROLES.HR } } } };
    case 'LINKED_ADMIN':
      return { linkedFrom: { is: { role: { name: SYSTEM_ROLES.ADMIN } } } };
    case 'EMPLOYEE':
      return {
        OR: [
          { linkedFrom: { is: null } },
          {
            linkedFrom: {
              is: { role: { name: { notIn: [SYSTEM_ROLES.HR, SYSTEM_ROLES.ADMIN] } } },
            },
          },
        ],
      };
  }
}

@Injectable()
export class ApprovalRoutingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  approverRoles(group: RequesterGroup): string[] {
    return approverRolesFor(this.settings.get('approvalRouting'), group);
  }

  /** Groups whose requests this role is routed to decide. */
  groupsDecidableBy(roleName: string): RequesterGroup[] {
    return REQUESTER_GROUPS.filter((g) => this.approverRoles(g).includes(roleName));
  }

  /** Routing view of a user: their group and all accounts of the same person. */
  async requester(userId: string, tx: Db = this.prisma): Promise<Requester> {
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        managerId: true,
        linkedUserId: true,
        linkedFrom: { select: { id: true, role: { select: { name: true } } } },
      },
    });
    if (!user) throw new NotFoundException('Employee not found');
    return {
      id: user.id,
      group: requesterGroupFor(user.linkedFrom?.role.name ?? null),
      samePersonIds: [user.id, user.linkedUserId, user.linkedFrom?.id].filter(
        (id): id is string => typeof id === 'string',
      ),
      managerId: user.managerId,
    };
  }

  /**
   * Active users who may decide this requester's requests (never the same person). The
   * requester's manager counts unless `includeManager` is false (people who are only told about
   * something, not asked to decide it, come from the routed roles alone).
   */
  async eligibleApproverIds(
    requester: Requester,
    tx: Db = this.prisma,
    options: { includeManager?: boolean } = {},
  ): Promise<string[]> {
    const includeManager = options.includeManager ?? true;
    const users = await tx.user.findMany({
      where: {
        isActive: true,
        id: { notIn: requester.samePersonIds },
        role: {
          permissions: { has: 'approvals.manage' },
        },
        OR: [
          { role: { name: { in: this.approverRoles(requester.group) } } },
          ...(includeManager && requester.managerId ? [{ id: requester.managerId }] : []),
        ],
      },
      select: { id: true },
    });
    return users.map((u) => u.id);
  }

  async check(actor: AuthUser, requester: Requester, tx: Db = this.prisma): Promise<DecisionCheck> {
    const samePerson = requester.samePersonIds.includes(actor.id);
    const others = samePerson ? (await this.eligibleApproverIds(requester, tx)).length : 1;
    return checkDecision({
      routing: this.settings.get('approvalRouting'),
      requester,
      actor: {
        id: actor.id,
        roleName: actor.role.name,
        canManageApprovals: actor.permissions.includes('approvals.manage'),
      },
      otherEligibleApprovers: others,
      allowSoleAdminSelfApproval: this.settings.get('allowSoleAdminSelfApproval'),
    });
  }

  /**
   * Prisma filter for the requests this actor may decide: routed groups only, and requests from
   * the actor's own accounts only when the sole-Admin fallback applies. Returns null when the
   * actor may decide nothing. `selfApprovalUserIds` are own accounts decided via the fallback.
   */
  async decidableRequestWhere(
    actor: AuthUser,
  ): Promise<{ where: Prisma.RequestWhereInput; selfApprovalUserIds: Set<string> } | null> {
    const owner = await this.decidableOwnerFilter(actor);
    return owner ? { where: owner.where, selfApprovalUserIds: owner.selfApprovalUserIds } : null;
  }

  /** The same rule for planned leave: plans (by owner) this actor may decide. */
  async decidablePlanWhere(
    actor: AuthUser,
  ): Promise<{ where: Prisma.LeavePlanWhereInput; selfApprovalUserIds: Set<string> } | null> {
    return this.decidableOwnerFilter(actor);
  }

  /** The same rule for compensatory off claims: claims (by owner) this actor may decide. */
  async decidableCompOffWhere(
    actor: AuthUser,
  ): Promise<{ where: Prisma.CompOffGrantWhereInput; selfApprovalUserIds: Set<string> } | null> {
    return this.decidableOwnerFilter(actor);
  }

  /** Filter on the owner of a request or plan (both have `userId` and `user`). */
  private async decidableOwnerFilter(actor: AuthUser): Promise<{
    where: { userId: { notIn: string[] }; user: Prisma.UserWhereInput };
    selfApprovalUserIds: Set<string>;
  } | null> {
    if (!actor.permissions.includes('approvals.manage')) return null;
    const groups = this.groupsDecidableBy(actor.role.name);

    const me = await this.requester(actor.id);
    const blocked: string[] = [];
    const selfApprovalUserIds = new Set<string>();
    for (const id of me.samePersonIds) {
      const check = await this.check(actor, await this.requester(id));
      if (check.allowed && check.selfApproval) selfApprovalUserIds.add(id);
      else blocked.push(id);
    }
    return {
      where: {
        userId: { notIn: blocked },
        user: {
          OR: [...groups.map(groupUserWhere), { managerId: actor.id }],
        },
      },
      selfApprovalUserIds,
    };
  }
}
