import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { todayInTimezone, toIsoDate } from '../../common/dates';
import { MAIL_EVENTS, MailSetupProblemEvent } from '../../mail/mail.events';
import { PrismaService } from '../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { NotificationStreamService } from '../notification-stream.service';
import { NotificationsService, SYSTEM_NOTIFICATIONS } from '../notifications.service';

export const EMAIL_LOG_LINK = '/admin/email';

/**
 * Tells Admins (in-app) when email delivery is broken (the mail module emits
 * mail.setup_problem on an auth / delegation failure or too many failures). At most one alert per
 * Admin per day.
 */
@Injectable()
export class EmailProblemListener {
  private readonly logger = new Logger(EmailProblemListener.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly stream: NotificationStreamService,
    private readonly settings: SettingsService,
  ) {}

  @OnEvent(MAIL_EVENTS.SETUP_PROBLEM, { suppressErrors: true })
  async onSetupProblem(event: MailSetupProblemEvent): Promise<number> {
    return this.setupProblem(event.reason);
  }

  async setupProblem(reason: string): Promise<number> {
    try {
      const admins = await this.prisma.user.findMany({
        where: { isActive: true, role: { permissions: { has: 'settings.manage' } } },
        select: { id: true },
      });
      const day = toIsoDate(todayInTimezone(this.settings.get('companyTimezone')));
      const rows = await this.notifications.createMany(
        admins.map((a) => ({
          recipientId: a.id,
          type: SYSTEM_NOTIFICATIONS.EMAIL_PROBLEM,
          title: 'Email setup problem',
          message: `Emails are not being delivered: ${reason}. Check the Google Workspace setup and the email log.`,
          link: EMAIL_LOG_LINK,
          entityId: `email-setup:${day}`,
        })),
      );
      await this.stream.publish(rows);
      if (rows.length > 0)
        this.logger.warn(`Email setup problem reported to ${rows.length} Admin(s)`);
      return rows.length;
    } catch (error) {
      this.logger.error(`Could not alert Admins: ${(error as Error).message}`);
      return 0;
    }
  }
}
