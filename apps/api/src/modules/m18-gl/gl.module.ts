import { Module } from '@nestjs/common';
import { OrgModule } from '../m01-org';
import { GlService } from './gl.service';

@Module({
  imports: [OrgModule],
  providers: [GlService],
  exports: [GlService],
})
export class GlModule {}
