import { Module } from '@nestjs/common';
import { ApprovalRoutingService } from '../approvals/approval-routing.service';
import { HolidaysModule } from '../holidays/holidays.module';
import { RequestDecisionsService } from './request-decisions.service';
import { RequestsController } from './requests.controller';
import { RequestsService } from './requests.service';

@Module({
  imports: [HolidaysModule],
  controllers: [RequestsController],
  providers: [RequestsService, RequestDecisionsService, ApprovalRoutingService],
  exports: [RequestsService, RequestDecisionsService, ApprovalRoutingService],
})
export class RequestsModule {}
