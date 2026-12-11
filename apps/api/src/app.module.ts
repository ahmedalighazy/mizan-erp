import { Module } from '@nestjs/common';
import { HealthController } from './health/health.controller';
import { OrgModule } from './modules/m01-org';
import { IamModule } from './modules/m02-iam';

@Module({
  imports: [OrgModule, IamModule],
  controllers: [HealthController],
})
export class AppModule {}
