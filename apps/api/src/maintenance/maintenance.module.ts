import { Module } from '@nestjs/common';
import { AttendanceModule } from '../attendance/attendance.module';
import { LeavePlansModule } from '../leave-plans/leave-plans.module';
import { MailModule } from '../mail/mail.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { MaintenanceController } from './maintenance.controller';
import { MaintenanceProcessor } from './maintenance.processor';

/** The `maintenance` queue: purges and safety sweeps across features. */
@Module({
  imports: [NotificationsModule, MailModule, AttendanceModule, LeavePlansModule],
  controllers: [MaintenanceController],
  providers: [MaintenanceProcessor],
  exports: [MaintenanceProcessor],
})
export class MaintenanceModule {}
