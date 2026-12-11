import { Module } from '@nestjs/common';
import { HealthController } from './health/health.controller';
import { SampleAModule } from './modules/sample-a';
import { SampleBModule } from './modules/sample-b';

@Module({
  imports: [SampleAModule, SampleBModule],
  controllers: [HealthController],
})
export class AppModule {}
