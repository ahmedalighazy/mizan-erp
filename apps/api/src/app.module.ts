import { Module } from '@nestjs/common';
import { HealthController } from './health/health.controller';

// No business module yet (PROMPTS.md Session 1: "Do not build any business
// module yet"). Real modules (M01, M02, ...) land in Session 2+, each wired
// in here and enforced by the module-boundary lint rule.
@Module({
  controllers: [HealthController],
})
export class AppModule {}
