import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ApprovalsModule } from './approvals/approvals.module';
import { AttendanceModule } from './attendance/attendance.module';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { BalancesModule } from './balances/balances.module';
import { CalendarModule } from './calendar/calendar.module';
import { CompOffModule } from './comp-off/comp-off.module';
import { HolidaysModule } from './holidays/holidays.module';
import { LeavePlansModule } from './leave-plans/leave-plans.module';
import { LeaveTypesModule } from './leave-types/leave-types.module';
import { MailModule } from './mail/mail.module';
import { MaintenanceModule } from './maintenance/maintenance.module';
import { NotificationsModule } from './notifications/notifications.module';
import { ReportsModule } from './reports/reports.module';
import { RolloverModule } from './rollover/rollover.module';
import { WfhLimitModule } from './requests/wfh-limit.module';
import { RequestsModule } from './requests/requests.module';
import { validateEnv } from './config/env.validation';
import { mailConfig } from './config/mail.config';
import { pushConfig } from './config/push.config';
import { queueConfig } from './config/queue.config';
import { redisConfig } from './config/redis.config';
import { EventsModule } from './events/events.module';
import { QueueModule } from './queue/queue.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { HealthController } from './health.controller';
import { PrismaModule } from './prisma/prisma.module';
import { PushModule } from './push/push.module';
import { RolesModule } from './roles/roles.module';
import { SettingsModule } from './settings/settings.module';
import { UsersModule } from './users/users.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnv,
      load: [redisConfig, queueConfig, mailConfig, pushConfig],
    }),
    // Default limit for every route; login has a stricter @Throttle.
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 300 }]),
    PrismaModule,
    EventsModule,
    QueueModule,
    PushModule,
    AuditModule,
    SettingsModule,
    AuthModule,
    BalancesModule,
    RolesModule,
    HolidaysModule,
    CalendarModule,
    NotificationsModule,
    LeaveTypesModule,
    WfhLimitModule,
    RequestsModule,
    LeavePlansModule,
    ApprovalsModule,
    AttendanceModule,
    DashboardModule,
    UsersModule,
    RolloverModule,
    ReportsModule,
    CompOffModule,
    MailModule,
    MaintenanceModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
