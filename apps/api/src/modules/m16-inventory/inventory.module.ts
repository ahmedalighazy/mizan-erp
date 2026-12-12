import { Module } from '@nestjs/common';
import { OrgModule } from '../m01-org';
import { GlModule } from '../m18-gl';
import { InventoryService } from './inventory.service';

@Module({
  imports: [OrgModule, GlModule],
  providers: [InventoryService],
  exports: [InventoryService],
})
export class InventoryModule {}
