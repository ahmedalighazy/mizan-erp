import { Module } from '@nestjs/common';
import { SampleAService } from './sample-a.service';
import { SampleBModule } from '../sample-b';

@Module({
  imports: [SampleBModule],
  providers: [SampleAService],
  exports: [SampleAService],
})
export class SampleAModule {}
