import { Module } from '@nestjs/common';
import { HealthController } from './health/health.controller';
import { OrgModule } from './modules/m01-org';
import { IamModule } from './modules/m02-iam';
import { GlModule } from './modules/m18-gl';
import { ItemsModule } from './modules/m15-items';
import { InventoryModule } from './modules/m16-inventory';
import { BranchesController } from './http/branches.controller';
import { PermissionGuard } from './auth/permission.guard';

@Module({
  imports: [OrgModule, IamModule, GlModule, ItemsModule, InventoryModule],
  controllers: [HealthController, BranchesController],
  providers: [PermissionGuard],
})
export class AppModule {}
