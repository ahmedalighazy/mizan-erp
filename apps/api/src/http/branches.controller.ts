import { Controller, Get, NotFoundException, Param, UseGuards } from '@nestjs/common';
import { OrgService } from '../modules/m01-org';
import { PermissionGuard } from '../auth/permission.guard';
import { RequirePermission } from '../auth/require-permission.decorator';

/**
 * The one real guarded read endpoint for Session 2's permission+scope guard
 * (M01-UAT-002 / M02-UAT-002): requires 'org.read' AND that the caller's
 * scope covers this branch, enforced by PermissionGuard.
 */
@Controller('org/branches')
@UseGuards(PermissionGuard)
export class BranchesController {
  constructor(private readonly org: OrgService) {}

  @Get(':id')
  @RequirePermission('org.read', { scopeFrom: 'branchId' })
  async getBranch(@Param('id') id: string) {
    const branch = await this.org.getBranchById(id);
    if (!branch) {
      throw new NotFoundException();
    }
    return branch;
  }
}
