import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { currentDb } from '../../db/context';
import { OrgService } from '../m01-org';
import { identities, memberships, permissions, roleAssignments, rolePermissions, roles } from './db/schema';

export type ScopeType = 'tenant' | 'legal_entity' | 'branch' | 'location';

export interface Identity {
  id: string;
  email: string;
}

export interface Membership {
  id: string;
  identityId: string;
  tenantId: string;
  status: string;
}

export interface Role {
  id: string;
  tenantId: string;
  code: string;
  name: string;
}

export interface RoleAssignment {
  id: string;
  tenantId: string;
  membershipId: string;
  roleId: string;
  scopeType: ScopeType;
  scopeId: string;
  validFrom: string;
  validTo: string | null;
}

export interface Permission {
  id: string;
  code: string;
  description: string;
}

export interface Scope {
  branchId?: string;
}

/**
 * M02's public service — the only place that decides "who can do what, on
 * what data" (M02 section 1). Reaches m01-org only through its barrel
 * (OrgService), never its `./db/schema` (module boundary, CLAUDE.md rule #1).
 */
@Injectable()
export class IamService {
  constructor(private readonly org: OrgService) {}

  async upsertIdentity(input: { email: string }): Promise<Identity> {
    // email is the only non-generated column besides id/createdAt, so there's
    // nothing to set on conflict (Drizzle rejects an empty `set`) — just
    // leave the existing row alone and re-select it.
    await currentDb()
      .insert(identities)
      .values({ id: randomUUID(), email: input.email })
      .onConflictDoNothing({ target: identities.email });
    const [row] = await currentDb().select().from(identities).where(eq(identities.email, input.email));
    return row as Identity;
  }

  async upsertMembership(input: { identityId: string; tenantId: string }): Promise<Membership> {
    const [row] = await currentDb()
      .insert(memberships)
      .values({ id: randomUUID(), identityId: input.identityId, tenantId: input.tenantId })
      .onConflictDoUpdate({
        target: [memberships.identityId, memberships.tenantId],
        set: { status: 'active' },
      })
      .returning();
    return row as Membership;
  }

  async upsertRole(input: { tenantId: string; code: string; name: string }): Promise<Role> {
    const [row] = await currentDb()
      .insert(roles)
      .values({ id: randomUUID(), tenantId: input.tenantId, code: input.code, name: input.name })
      .onConflictDoUpdate({
        target: [roles.tenantId, roles.code],
        set: { name: input.name },
      })
      .returning();
    return row as Role;
  }

  async upsertRoleAssignment(input: {
    tenantId: string;
    membershipId: string;
    roleId: string;
    scopeType: ScopeType;
    scopeId: string;
    validFrom: string;
    validTo?: string | null;
  }): Promise<RoleAssignment> {
    const [row] = await currentDb()
      .insert(roleAssignments)
      .values({
        id: randomUUID(),
        tenantId: input.tenantId,
        membershipId: input.membershipId,
        roleId: input.roleId,
        scopeType: input.scopeType,
        scopeId: input.scopeId,
        validFrom: input.validFrom,
        validTo: input.validTo ?? null,
      })
      .onConflictDoUpdate({
        target: [
          roleAssignments.membershipId,
          roleAssignments.roleId,
          roleAssignments.scopeType,
          roleAssignments.scopeId,
        ],
        set: { validFrom: input.validFrom, validTo: input.validTo ?? null },
      })
      .returning();
    return row as RoleAssignment;
  }

  async upsertPermission(input: { code: string; description: string }): Promise<Permission> {
    const [row] = await currentDb()
      .insert(permissions)
      .values({ id: randomUUID(), code: input.code, description: input.description })
      .onConflictDoUpdate({ target: permissions.code, set: { description: input.description } })
      .returning();
    return row as Permission;
  }

  async grantPermissionToRole(input: { roleId: string; permissionId: string }): Promise<void> {
    await currentDb()
      .insert(rolePermissions)
      .values({ id: randomUUID(), roleId: input.roleId, permissionId: input.permissionId })
      .onConflictDoNothing({ target: [rolePermissions.roleId, rolePermissions.permissionId] });
  }

  async getIdentityByEmail(email: string): Promise<Identity | null> {
    const [row] = await currentDb().select().from(identities).where(eq(identities.email, email));
    return (row as Identity) ?? null;
  }

  async getMembership(identityId: string, tenantId: string): Promise<Membership | null> {
    const [row] = await currentDb()
      .select()
      .from(memberships)
      .where(and(eq(memberships.identityId, identityId), eq(memberships.tenantId, tenantId)));
    return (row as Membership) ?? null;
  }

  /** This membership's role assignments that are valid today (CMN: scope + validity dates). */
  private async getActiveAssignments(membershipId: string, tenantId: string): Promise<RoleAssignment[]> {
    const assignments = await currentDb()
      .select()
      .from(roleAssignments)
      .where(and(eq(roleAssignments.membershipId, membershipId), eq(roleAssignments.tenantId, tenantId)));

    const today = new Date().toISOString().slice(0, 10);
    return (assignments as RoleAssignment[]).filter(
      (a) => a.validFrom <= today && (!a.validTo || a.validTo >= today),
    );
  }

  private async roleHasPermission(roleId: string, permissionCode: string): Promise<boolean> {
    const rows = await currentDb()
      .select({ id: rolePermissions.id })
      .from(rolePermissions)
      .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
      .where(and(eq(rolePermissions.roleId, roleId), eq(permissions.code, permissionCode)));
    return rows.length > 0;
  }

  /** Does a single active assignment's scope cover this branch? (shared by getAccessibleBranchIds and can()) */
  private async assignmentCoversBranch(assignment: RoleAssignment, branchId: string): Promise<boolean> {
    if (assignment.scopeType === 'tenant') return true;
    if (assignment.scopeType === 'branch') return assignment.scopeId === branchId;
    if (assignment.scopeType === 'legal_entity') {
      return (await this.org.listBranchIdsForLegalEntity(assignment.scopeId)).includes(branchId);
    }
    if (assignment.scopeType === 'location') {
      return (await this.org.getBranchIdForLocation(assignment.scopeId)) === branchId;
    }
    return false;
  }

  /**
   * Resolves the branch ids a membership's currently-active role assignments
   * grant access to, expanding legal_entity/location-scoped assignments down
   * to the branches they cover via m01-org's public service. Returns 'ALL'
   * when any active assignment is tenant-scoped.
   */
  async getAccessibleBranchIds(membershipId: string, tenantId: string): Promise<'ALL' | Set<string>> {
    const active = await this.getActiveAssignments(membershipId, tenantId);

    const branchIds = new Set<string>();
    for (const assignment of active) {
      if (assignment.scopeType === 'tenant') {
        return 'ALL';
      }
      if (assignment.scopeType === 'branch') {
        branchIds.add(assignment.scopeId);
      } else if (assignment.scopeType === 'legal_entity') {
        for (const id of await this.org.listBranchIdsForLegalEntity(assignment.scopeId)) {
          branchIds.add(id);
        }
      } else if (assignment.scopeType === 'location') {
        const branchId = await this.org.getBranchIdForLocation(assignment.scopeId);
        if (branchId) branchIds.add(branchId);
      }
    }
    return branchIds;
  }

  /** The authorization decision a route guard calls: can this membership read/act on this branch? */
  async canAccessBranch(membershipId: string, tenantId: string, branchId: string): Promise<boolean> {
    const accessible = await this.getAccessibleBranchIds(membershipId, tenantId);
    return accessible === 'ALL' || accessible.has(branchId);
  }

  /**
   * The general authorization decision: does this membership hold
   * `permissionCode` (via any of its currently-active role assignments), AND
   * — when `scope.branchId` is given — does that same assignment's scope
   * cover that branch? Combines permission + scope + validity dates in one
   * place, so a route guard never has to re-derive this logic.
   */
  async can(membershipId: string, tenantId: string, permissionCode: string, scope?: Scope): Promise<boolean> {
    const active = await this.getActiveAssignments(membershipId, tenantId);
    for (const assignment of active) {
      if (!(await this.roleHasPermission(assignment.roleId, permissionCode))) continue;
      if (!scope?.branchId) return true;
      if (await this.assignmentCoversBranch(assignment, scope.branchId)) return true;
    }
    return false;
  }
}
