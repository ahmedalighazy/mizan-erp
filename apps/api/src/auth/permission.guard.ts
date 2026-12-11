import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { OrgService } from '../modules/m01-org';
import { IamService } from '../modules/m02-iam';
import { REQUIRE_PERMISSION_KEY, type RequirePermissionOptions } from './require-permission.decorator';

/**
 * DEV-ONLY authentication: identifies the caller from `X-User-Email` /
 * `X-Tenant-Code` request headers. There is no real login flow yet (no
 * session/JWT work has landed) — this exists only so a permission+scope
 * guard has something real to enforce and test. It is hard-disabled in
 * production: NODE_ENV=production always gets a 401, never a header-based
 * identity, so this can never become an accidental backdoor in a real
 * deployment.
 */
@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly org: OrgService,
    private readonly iam: IamService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const options = this.reflector.get<RequirePermissionOptions | undefined>(
      REQUIRE_PERMISSION_KEY,
      context.getHandler(),
    );
    if (!options) return true; // no @RequirePermission on this handler

    if (process.env.NODE_ENV === 'production') {
      throw new UnauthorizedException(
        'Dev-only X-User-Email header auth is disabled in production (no real login flow exists yet).',
      );
    }

    const request = context.switchToHttp().getRequest();
    const email = request.headers['x-user-email'];
    const tenantCode = request.headers['x-tenant-code'];
    if (!email || !tenantCode) {
      throw new UnauthorizedException('Missing X-User-Email / X-Tenant-Code headers (dev-only auth).');
    }

    const tenant = await this.org.getTenantByCode(String(tenantCode));
    if (!tenant) throw new UnauthorizedException('Unknown tenant.');

    const identity = await this.iam.getIdentityByEmail(String(email));
    if (!identity) throw new UnauthorizedException('Unknown identity.');

    const membership = await this.iam.getMembership(identity.id, tenant.id);
    if (!membership) throw new UnauthorizedException('No membership in this tenant.');

    const branchId = options.scopeFrom === 'branchId' ? request.params?.id : undefined;

    const allowed = await this.iam.can(membership.id, tenant.id, options.permission, branchId ? { branchId } : undefined);
    if (!allowed) {
      throw new ForbiddenException(
        `Missing permission '${options.permission}'${branchId ? ' for this branch' : ''}.`,
      );
    }
    return true;
  }
}
