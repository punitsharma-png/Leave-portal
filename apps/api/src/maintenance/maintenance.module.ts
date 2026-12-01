import { Module } from '@nestjs/common';
import { AttendanceModule } from '../attendance/attendance.module';
import { MailModule } from '../mail/mail.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { MaintenanceProcessor } from './maintenance.processor';

/** The `maintenance` queue: purges and safety sweeps across features. */
@Module({
  imports: [NotificationsModule, MailModule, AttendanceModule],
  providers: [MaintenanceProcessor],
  exports: [MaintenanceProcessor],
})
export class MaintenanceModule {}
