import { Module } from '@nestjs/common';
import { SampleBService } from './sample-b.service';

@Module({
  providers: [SampleBService],
  exports: [SampleBService],
})
export class SampleBModule {}
