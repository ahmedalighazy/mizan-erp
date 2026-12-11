import { Module } from '@nestjs/common';
import { OrgModule } from '../m01-org';
import { IamService } from './iam.service';

@Module({
  imports: [OrgModule],
  providers: [IamService],
  exports: [IamService],
})
export class IamModule {}
