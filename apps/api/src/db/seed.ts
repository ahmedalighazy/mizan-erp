import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { OrgService, type LocationType } from '../modules/m01-org';
import { DEFAULT_ROLE_PERMISSIONS, IamService, PERMISSION_CATALOG } from '../modules/m02-iam';

// Seed data never has a real validFrom date in the YAML — it's test/dev/demo
// data (CLAUDE.md: "شركة النيل" is the fictional test company, never the
// real pilot customer), so role assignments are simply "valid since always".
const SEED_VALID_FROM = '2020-01-01';

interface SeedLocation {
  code: string;
  name_ar: string;
  type: string;
  allow_negative?: boolean;
}

interface SeedBranch {
  code: string;
  name_ar: string;
  locations: SeedLocation[];
}

interface SeedLegalEntity {
  code: string;
  name_ar: string;
  name_en?: string;
  functional_currency: string;
  tax_id?: string;
  fiscal_year_start: string;
  costing: string;
  branches: SeedBranch[];
  in_transit_location?: { code: string; name_ar: string; type: string };
}

interface SeedUserScope {
  entity?: string;
  branch?: string;
  locations?: string[];
}

interface SeedUser {
  username: string;
  role: string;
  scope?: SeedUserScope;
}

interface SeedFile {
  tenant: { code: string; name_ar: string };
  legal_entities: SeedLegalEntity[];
  users: SeedUser[];
}

/**
 * Loads `seed/fake_company.yaml` (or an equivalent fixture file) into
 * tenants/legal entities/branches/locations (M01) and
 * identities/memberships/roles/role assignments (M02).
 *
 * Idempotent: every write is an upsert keyed on the row's natural key
 * (tenant code, (tenant,entity) code, (entity,branch) code, (branch,
 * location) code, identity email, (identity,tenant) membership, (tenant,
 * role) code, (membership,role,scope) role assignment), so running this
 * twice against the same database produces the same rows, not duplicates.
 */
export async function loadSeed(filePath: string): Promise<void> {
  const data = parse(readFileSync(filePath, 'utf8')) as SeedFile;

  const org = new OrgService();
  const iam = new IamService(org);

  const tenant = await org.upsertTenant({ code: data.tenant.code, nameAr: data.tenant.name_ar });

  const permissionsByCode = new Map<string, { id: string }>();
  for (const definition of PERMISSION_CATALOG) {
    permissionsByCode.set(definition.code, await iam.upsertPermission(definition));
  }

  const roleCodes = new Set(data.users.map((u) => u.role));
  const rolesByCode = new Map<string, { id: string }>();
  for (const code of roleCodes) {
    const role = await iam.upsertRole({ tenantId: tenant.id, code, name: code });
    rolesByCode.set(code, role);

    for (const permissionCode of DEFAULT_ROLE_PERMISSIONS[code] ?? []) {
      const permission = permissionsByCode.get(permissionCode);
      if (permission) {
        await iam.grantPermissionToRole({ roleId: role.id, permissionId: permission.id });
      }
    }
  }

  const entitiesByCode = new Map<string, { id: string }>();
  const branchesByCode = new Map<string, { id: string }>();
  const locationsById = new Map<string, { id: string; branchId: string | null }>();

  for (const entitySeed of data.legal_entities) {
    const entity = await org.upsertLegalEntity({
      tenantId: tenant.id,
      code: entitySeed.code,
      nameAr: entitySeed.name_ar,
      nameEn: entitySeed.name_en,
      functionalCurrency: entitySeed.functional_currency,
      taxId: entitySeed.tax_id,
      fiscalYearStart: entitySeed.fiscal_year_start,
      costingMethod: entitySeed.costing,
    });
    entitiesByCode.set(entitySeed.code, entity);

    for (const branchSeed of entitySeed.branches) {
      const branch = await org.upsertBranch({
        tenantId: tenant.id,
        legalEntityId: entity.id,
        code: branchSeed.code,
        nameAr: branchSeed.name_ar,
      });
      branchesByCode.set(branchSeed.code, branch);

      for (const locationSeed of branchSeed.locations) {
        const location = await org.upsertLocation({
          tenantId: tenant.id,
          legalEntityId: entity.id,
          branchId: branch.id,
          code: locationSeed.code,
          nameAr: locationSeed.name_ar,
          type: locationSeed.type as Exclude<LocationType, 'in_transit'>,
          allowNegative: locationSeed.allow_negative,
        });
        locationsById.set(locationSeed.code, { id: location.id, branchId: branch.id });
      }
    }

    if (entitySeed.in_transit_location) {
      const transitLocation = await org.upsertInTransitLocation({
        tenantId: tenant.id,
        legalEntityId: entity.id,
        code: entitySeed.in_transit_location.code,
        nameAr: entitySeed.in_transit_location.name_ar,
      });
      locationsById.set(entitySeed.in_transit_location.code, { id: transitLocation.id, branchId: null });
    }
  }

  for (const userSeed of data.users) {
    const identity = await iam.upsertIdentity({ email: `${userSeed.username}@mizan.test` });
    const membership = await iam.upsertMembership({ identityId: identity.id, tenantId: tenant.id });
    const role = rolesByCode.get(userSeed.role);
    if (!role) continue;

    const scope = userSeed.scope;
    if (!scope) {
      await iam.upsertRoleAssignment({
        tenantId: tenant.id,
        membershipId: membership.id,
        roleId: role.id,
        scopeType: 'tenant',
        scopeId: tenant.id,
        validFrom: SEED_VALID_FROM,
      });
      continue;
    }

    if (scope.entity) {
      const entity = entitiesByCode.get(scope.entity);
      if (entity) {
        await iam.upsertRoleAssignment({
          tenantId: tenant.id,
          membershipId: membership.id,
          roleId: role.id,
          scopeType: 'legal_entity',
          scopeId: entity.id,
          validFrom: SEED_VALID_FROM,
        });
      }
    }

    if (scope.branch) {
      const branch = branchesByCode.get(scope.branch);
      if (branch) {
        await iam.upsertRoleAssignment({
          tenantId: tenant.id,
          membershipId: membership.id,
          roleId: role.id,
          scopeType: 'branch',
          scopeId: branch.id,
          validFrom: SEED_VALID_FROM,
        });
      }
    }

    if (scope.locations) {
      for (const locationCode of scope.locations) {
        const location = locationsById.get(locationCode);
        if (location) {
          await iam.upsertRoleAssignment({
            tenantId: tenant.id,
            membershipId: membership.id,
            roleId: role.id,
            scopeType: 'location',
            scopeId: location.id,
            validFrom: SEED_VALID_FROM,
          });
        }
      }
    }
  }
}
