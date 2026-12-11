import { Module } from '@nestjs/common';
import { BossService } from './queue/boss.service';

@Module({
  providers: [BossService],
})
export class WorkerModule {}
