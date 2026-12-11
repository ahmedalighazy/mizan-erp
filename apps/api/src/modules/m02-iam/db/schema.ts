import { pgSchema, uuid, text, date, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';

// M02 — who can do what, on what data. tenantId/legalEntityId/branchId-shaped
// columns here (tenantId, scopeId) are LOGICAL references to m01-org's rows,
// validated in application code (org.service.ts), not DB foreign keys —
// cross-schema FKs would couple two modules' migrations together, which
// defeats the point of "one schema per module".
export const m02IamSchema = pgSchema('m02_iam');

// A person's identity, by email, independent of any tenant (M02 spec: "هوية
// واحدة" — the same person can be a member of more than one tenant).
export const identities = m02IamSchema.table(
  'identities',
  {
    id: uuid('id').primaryKey(),
    email: text('email').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    emailUnique: uniqueIndex('identities_email_unique').on(table.email),
  }),
);

// An identity's membership in one tenant — the thing a role is assigned to.
export const memberships = m02IamSchema.table(
  'memberships',
  {
    id: uuid('id').primaryKey(),
    identityId: uuid('identity_id')
      .notNull()
      .references(() => identities.id),
    tenantId: uuid('tenant_id').notNull(),
    status: text('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    identityTenantUnique: uniqueIndex('memberships_identity_tenant_unique').on(table.identityId, table.tenantId),
  }),
);

export const roles = m02IamSchema.table(
  'roles',
  {
    id: uuid('id').primaryKey(),
    tenantId: uuid('tenant_id').notNull(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    tenantCodeUnique: uniqueIndex('roles_tenant_code_unique').on(table.tenantId, table.code),
  }),
);

// A fixed catalog of permission codes, shipped by each module (M02 spec:
// "كتالوج ثابت يصدر مع كل موديول") — global, not tenant-scoped, unlike roles.
export const permissions = m02IamSchema.table(
  'permissions',
  {
    id: uuid('id').primaryKey(),
    code: text('code').notNull(),
    description: text('description').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    codeUnique: uniqueIndex('permissions_code_unique').on(table.code),
  }),
);

export const rolePermissions = m02IamSchema.table(
  'role_permissions',
  {
    id: uuid('id').primaryKey(),
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id),
    permissionId: uuid('permission_id')
      .notNull()
      .references(() => permissions.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    rolePermissionUnique: uniqueIndex('role_permissions_role_permission_unique').on(
      table.roleId,
      table.permissionId,
    ),
  }),
);

// scopeType/scopeId together say what the assignment grants access to:
//   'tenant'       -> scopeId is the tenant id itself (whole tenant)
//   'legal_entity' -> scopeId is a m01-org LegalEntity id
//   'branch'       -> scopeId is a m01-org Branch id
//   'location'     -> scopeId is a m01-org Location id
export const roleAssignments = m02IamSchema.table(
  'role_assignments',
  {
    id: uuid('id').primaryKey(),
    tenantId: uuid('tenant_id').notNull(),
    membershipId: uuid('membership_id')
      .notNull()
      .references(() => memberships.id),
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id),
    scopeType: text('scope_type').notNull(),
    scopeId: uuid('scope_id').notNull(),
    validFrom: date('valid_from').notNull(),
    validTo: date('valid_to'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    naturalKeyUnique: uniqueIndex('role_assignments_natural_key_unique').on(
      table.membershipId,
      table.roleId,
      table.scopeType,
      table.scopeId,
    ),
  }),
);
