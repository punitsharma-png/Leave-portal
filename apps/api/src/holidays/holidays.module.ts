import { Module } from '@nestjs/common';
import { HolidayCalendarService } from './holiday-calendar.service';
import { HolidayImpactService } from './holiday-impact.service';
import { HolidaysController } from './holidays.controller';
import { HolidaysService } from './holidays.service';

@Module({
  controllers: [HolidaysController],
  providers: [HolidaysService, HolidayCalendarService, HolidayImpactService],
  exports: [HolidayCalendarService],
})
export class HolidaysModule {}
