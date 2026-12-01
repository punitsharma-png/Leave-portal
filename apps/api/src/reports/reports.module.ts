import { Module } from '@nestjs/common';
import { HolidaysModule } from '../holidays/holidays.module';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

@Module({
  imports: [HolidaysModule],
  controllers: [ReportsController],
  providers: [ReportsService],
})
export class ReportsModule {}
