import { SetMetadata } from '@nestjs/common';

export const REQUIRE_PERMISSION_KEY = 'requirePermission';

export interface RequirePermissionOptions {
  permission: string;
  // Which route param to read as the scope's branch id, if any. Only
  // 'branchId' is supported today — the one guarded endpoint so far
  // (GET /org/branches/:id) has its :id route param be the branch id itself.
  scopeFrom?: 'branchId';
}

export const RequirePermission = (
  permission: string,
  options?: Omit<RequirePermissionOptions, 'permission'>,
) => SetMetadata<string, RequirePermissionOptions>(REQUIRE_PERMISSION_KEY, { permission, ...options });
