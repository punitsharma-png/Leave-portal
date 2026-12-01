import { Module } from '@nestjs/common';
import { ConfigService, type ConfigType } from '@nestjs/config';
import type { AppEnv } from '../config/env.validation';
import { mailConfig } from '../config/mail.config';
import { RequestsModule } from '../requests/requests.module';
import { AdminEmailController } from './admin-email.controller';
import { DevEmailPreviewController } from './dev-email-preview.controller';
import { EmailFactsService } from './email-facts.service';
import { EmailLogService } from './email-log.service';
import { EmailListener } from './listeners/email.listener';
import { MailService } from './mail.service';
import { EmailProcessor } from './processors/email.processor';
import { ConsoleTransport } from './transports/console.transport';
import { GmailApiTransport } from './transports/gmail-api.transport';
import { MAIL_TRANSPORT, type MailTransport } from './transports/mail-transport';

/** Email through Google Workspace (Gmail API) or the console in development. */
@Module({
  imports: [RequestsModule],
  controllers: [AdminEmailController, DevEmailPreviewController],
  providers: [
    {
      provide: MAIL_TRANSPORT,
      inject: [mailConfig.KEY, ConfigService],
      useFactory: (
        config: ConfigType<typeof mailConfig>,
        env: ConfigService<AppEnv, true>,
      ): MailTransport =>
        config.transport === 'gmail'
          ? new GmailApiTransport(config)
          : new ConsoleTransport({
              hideSensitive: env.get('NODE_ENV', { infer: true }) === 'production',
            }),
    },
    EmailLogService,
    MailService,
    EmailProcessor,
    EmailFactsService,
    EmailListener,
  ],
  exports: [MailService, EmailLogService, EmailFactsService],
})
export class MailModule {}
