import { Module } from '@nestjs/common';
import { HealthController } from './health/health.controller';
import { OrgModule } from './modules/m01-org';
import { IamModule } from './modules/m02-iam';
import { BranchesController } from './http/branches.controller';
import { PermissionGuard } from './auth/permission.guard';

@Module({
  imports: [OrgModule, IamModule],
  controllers: [HealthController, BranchesController],
  providers: [PermissionGuard],
})
export class AppModule {}
