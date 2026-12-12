import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { currentDb } from '../../db/context';
import { branches, legalEntities, locations, tenants } from './db/schema';

export type LocationType = 'warehouse' | 'damaged' | 'returns_hold' | 'in_transit' | 'pos';

export interface Tenant {
  id: string;
  code: string;
  nameAr: string;
}

export interface LegalEntity {
  id: string;
  tenantId: string;
  code: string;
  nameAr: string;
  nameEn: string | null;
  functionalCurrency: string;
  taxId: string | null;
  fiscalYearStart: string;
  costingMethod: string;
  status: string;
}

export interface Branch {
  id: string;
  tenantId: string;
  legalEntityId: string;
  code: string;
  nameAr: string;
  status: string;
}

export interface Location {
  id: string;
  tenantId: string;
  legalEntityId: string;
  // Only null for type === 'in_transit' — that location belongs to the
  // legal entity, not one of its branches (DB check constraint enforces this).
  branchId: string | null;
  code: string;
  nameAr: string;
  type: LocationType;
  allowNegative: boolean;
  status: string;
}

/**
 * M01's public service — every other module reaches tenant/legal
 * entity/branch/location data only through here, never through
 * `./db/schema` directly (module boundary, CLAUDE.md rule #1).
 */
@Injectable()
export class OrgService {
  async upsertTenant(input: { code: string; nameAr: string }): Promise<Tenant> {
    const [row] = await currentDb()
      .insert(tenants)
      .values({ id: randomUUID(), code: input.code, nameAr: input.nameAr })
      .onConflictDoUpdate({ target: tenants.code, set: { nameAr: input.nameAr } })
      .returning();
    return row as Tenant;
  }

  async upsertLegalEntity(input: {
    tenantId: string;
    code: string;
    nameAr: string;
    nameEn?: string | null;
    functionalCurrency: string;
    taxId?: string | null;
    fiscalYearStart: string;
    costingMethod: string;
  }): Promise<LegalEntity> {
    const [row] = await currentDb()
      .insert(legalEntities)
      .values({
        id: randomUUID(),
        tenantId: input.tenantId,
        code: input.code,
        nameAr: input.nameAr,
        nameEn: input.nameEn ?? null,
        functionalCurrency: input.functionalCurrency,
        taxId: input.taxId ?? null,
        fiscalYearStart: input.fiscalYearStart,
        costingMethod: input.costingMethod,
      })
      .onConflictDoUpdate({
        target: [legalEntities.tenantId, legalEntities.code],
        set: {
          nameAr: input.nameAr,
          nameEn: input.nameEn ?? null,
          taxId: input.taxId ?? null,
          fiscalYearStart: input.fiscalYearStart,
          costingMethod: input.costingMethod,
        },
      })
      .returning();
    return row as LegalEntity;
  }

  async upsertBranch(input: {
    tenantId: string;
    legalEntityId: string;
    code: string;
    nameAr: string;
  }): Promise<Branch> {
    const [row] = await currentDb()
      .insert(branches)
      .values({
        id: randomUUID(),
        tenantId: input.tenantId,
        legalEntityId: input.legalEntityId,
        code: input.code,
        nameAr: input.nameAr,
      })
      .onConflictDoUpdate({
        target: [branches.legalEntityId, branches.code],
        set: { nameAr: input.nameAr },
      })
      .returning();
    return row as Branch;
  }

  async upsertLocation(input: {
    tenantId: string;
    legalEntityId: string;
    branchId: string;
    code: string;
    nameAr: string;
    type: Exclude<LocationType, 'in_transit'>;
    allowNegative?: boolean;
  }): Promise<Location> {
    const [row] = await currentDb()
      .insert(locations)
      .values({
        id: randomUUID(),
        tenantId: input.tenantId,
        legalEntityId: input.legalEntityId,
        branchId: input.branchId,
        code: input.code,
        nameAr: input.nameAr,
        type: input.type,
        allowNegative: input.allowNegative ?? false,
      })
      .onConflictDoUpdate({
        target: [locations.branchId, locations.code],
        set: { nameAr: input.nameAr, type: input.type, allowNegative: input.allowNegative ?? false },
      })
      .returning();
    return row as Location;
  }

  /**
   * The one location type with no branch (M01 section 5: "موقع قيد النقل"
   * belongs to the legal entity, shared across its branches). At most one
   * per legal entity — enforced by a partial unique index on
   * (legalEntityId) WHERE type = 'in_transit', which is also the conflict
   * target here so re-seeding stays idempotent.
   */
  async upsertInTransitLocation(input: {
    tenantId: string;
    legalEntityId: string;
    code: string;
    nameAr: string;
  }): Promise<Location> {
    const [row] = await currentDb()
      .insert(locations)
      .values({
        id: randomUUID(),
        tenantId: input.tenantId,
        legalEntityId: input.legalEntityId,
        branchId: null,
        code: input.code,
        nameAr: input.nameAr,
        type: 'in_transit',
        allowNegative: false,
      })
      .onConflictDoUpdate({
        target: [locations.legalEntityId],
        targetWhere: sql`${locations.type} = 'in_transit'`,
        set: { code: input.code, nameAr: input.nameAr },
      })
      .returning();
    return row as Location;
  }

  async getTenantByCode(code: string): Promise<Tenant | null> {
    const [row] = await currentDb().select().from(tenants).where(eq(tenants.code, code));
    return (row as Tenant) ?? null;
  }

  async getLegalEntityByCode(tenantId: string, code: string): Promise<LegalEntity | null> {
    const [row] = await currentDb()
      .select()
      .from(legalEntities)
      .where(and(eq(legalEntities.tenantId, tenantId), eq(legalEntities.code, code)));
    return (row as LegalEntity) ?? null;
  }

  async getLegalEntityById(id: string): Promise<LegalEntity | null> {
    const [row] = await currentDb().select().from(legalEntities).where(eq(legalEntities.id, id));
    return (row as LegalEntity) ?? null;
  }

  async getBranchByCode(legalEntityId: string, code: string): Promise<Branch | null> {
    const [row] = await currentDb()
      .select()
      .from(branches)
      .where(and(eq(branches.legalEntityId, legalEntityId), eq(branches.code, code)));
    return (row as Branch) ?? null;
  }

  async getBranchById(branchId: string): Promise<Branch | null> {
    const [row] = await currentDb().select().from(branches).where(eq(branches.id, branchId));
    return (row as Branch) ?? null;
  }

  async getLocationById(locationId: string): Promise<Location | null> {
    const [row] = await currentDb().select().from(locations).where(eq(locations.id, locationId));
    return (row as Location) ?? null;
  }

  /** Expands a legal-entity-scoped role assignment down to the branches it covers (used by m02-iam). */
  async listBranchIdsForLegalEntity(legalEntityId: string): Promise<string[]> {
    const rows = await currentDb()
      .select({ id: branches.id })
      .from(branches)
      .where(eq(branches.legalEntityId, legalEntityId));
    return rows.map((r) => r.id);
  }

  /** Expands a location-scoped role assignment up to its owning branch (used by m02-iam). */
  async getBranchIdForLocation(locationId: string): Promise<string | null> {
    const [row] = await currentDb()
      .select({ branchId: locations.branchId })
      .from(locations)
      .where(eq(locations.id, locationId));
    return row?.branchId ?? null;
  }
}
