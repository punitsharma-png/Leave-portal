import { Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  formatFrom,
  type MailTransport,
  type OutgoingMail,
  type SendResult,
} from './mail-transport';

/** Development: prints the email instead of sending it. Needs no Google credentials. */
export class ConsoleTransport implements MailTransport {
  readonly name = 'console' as const;
  private readonly logger = new Logger('ConsoleMail');
  /** the last messages "sent" (newest last), for tests and the dev preview */
  readonly outbox: (OutgoingMail & { messageId: string })[] = [];

  /** `hideSensitive` (production): emails holding a secret are neither printed nor kept. */
  constructor(private readonly options: { hideSensitive: boolean } = { hideSensitive: false }) {}

  send(mail: OutgoingMail): Promise<SendResult> {
    const messageId = `console-${randomUUID()}`;
    if (mail.sensitive && this.options.hideSensitive) {
      this.logger.log(
        `To: ${mail.to.join(', ')} | Subject: ${mail.subject} | [content hidden: it holds a secret link]`,
      );
      return Promise.resolve({ messageId });
    }
    this.outbox.push({ ...mail, messageId });
    if (this.outbox.length > 50) this.outbox.shift();
    this.logger.log(
      [
        `From: ${formatFrom(mail.fromName, mail.fromAddress)}`,
        `To: ${mail.to.join(', ') || '(none)'}`,
        mail.bcc.length > 0 ? `Bcc: ${mail.bcc.length} recipient(s)` : null,
        mail.replyTo ? `Reply-To: ${mail.replyTo}` : null,
        `Subject: ${mail.subject}`,
        '',
        mail.text,
      ]
        .filter((line): line is string => line !== null)
        .join('\n'),
    );
    return Promise.resolve({ messageId });
  }
}
