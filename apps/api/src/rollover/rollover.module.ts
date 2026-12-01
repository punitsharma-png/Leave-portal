import { Module } from '@nestjs/common';
import { RolloverController } from './rollover.controller';
import { RolloverService } from './rollover.service';

@Module({
  controllers: [RolloverController],
  providers: [RolloverService],
  exports: [RolloverService],
})
export class RolloverModule {}
