import { Module } from '@nestjs/common';
import { MailModule } from '../mail/mail.module';
import { PushModule } from '../push/push.module';
import { RequestsModule } from '../requests/requests.module';
import { DirectRecipientsRecorder } from './direct-recipients.recorder';
import { EmailProblemListener } from './listeners/email-problem.listener';
import { FanoutListener } from './listeners/fanout.listener';
import { LiveDeliveryListener } from './listeners/live-delivery.listener';
import { NotificationStreamService } from './notification-stream.service';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { AnnounceProcessor } from './processors/announce.processor';

/**
 * In-app notifications. Features never import this module: they emit domain events, and this
 * module records (DirectRecipientsRecorder), delivers (LiveDeliveryListener) and fans them out
 * (FanoutListener -> AnnounceProcessor).
 */
@Module({
  imports: [RequestsModule, MailModule, PushModule],
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    NotificationStreamService,
    DirectRecipientsRecorder,
    LiveDeliveryListener,
    FanoutListener,
    EmailProblemListener,
    AnnounceProcessor,
  ],
  exports: [NotificationsService, NotificationStreamService, AnnounceProcessor],
})
export class NotificationsModule {}
