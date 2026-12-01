import { Module } from '@nestjs/common';
import { HolidaysModule } from '../holidays/holidays.module';
import { RequestsModule } from '../requests/requests.module';
import { ApprovalsController } from './approvals.controller';
import { ApprovalsService } from './approvals.service';

@Module({
  imports: [RequestsModule, HolidaysModule],
  controllers: [ApprovalsController],
  providers: [ApprovalsService],
})
export class ApprovalsModule {}
