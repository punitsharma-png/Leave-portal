import { Global, Module } from '@nestjs/common';
import { HolidayCalendarService } from '../holidays/holiday-calendar.service';
import { WfhLimitService } from './wfh-limit.service';

/**
 * Global so requests, approvals, holidays and the dashboard share one WfhLimitService without
 * module cycles. HolidayCalendarService is stateless, so providing it here as well is safe.
 */
@Global()
@Module({
  providers: [WfhLimitService, HolidayCalendarService],
  exports: [WfhLimitService],
})
export class WfhLimitModule {}
