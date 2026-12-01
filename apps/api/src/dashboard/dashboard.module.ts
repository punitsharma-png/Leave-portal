import { Module } from '@nestjs/common';
import { HolidaysModule } from '../holidays/holidays.module';
import { RequestsModule } from '../requests/requests.module';
import { RolloverModule } from '../rollover/rollover.module';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';
import { PresenceCalculator } from './presence.calculator';
import { StaffDashboardService } from './staff-dashboard.service';

@Module({
  imports: [HolidaysModule, RequestsModule, RolloverModule],
  controllers: [DashboardController],
  providers: [DashboardService, StaffDashboardService, PresenceCalculator],
})
export class DashboardModule {}
