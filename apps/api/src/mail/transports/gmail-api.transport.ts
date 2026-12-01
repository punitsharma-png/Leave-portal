import type { MailConfig } from '../../config/mail.config';
import type { MailTransport, OutgoingMail, SendResult } from './mail-transport';
import { buildMime, toBase64Url } from './mime';

export const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';

/** The slice of the Gmail client this transport uses (lets tests pass a fake). */
export interface GmailSender {
  send(raw: string): Promise<{ id: string | null | undefined }>;
}

/**
 * Production: the Gmail API with a service account and domain-wide delegation. The service
 * account impersonates the mailbox the email is FROM (`subject`: the shared sender, or the person
 * when "send as each person" is on) with only the gmail.send scope. The message is then sent by
 * that user, so it also lands in their Sent folder. googleapis is loaded lazily, so development
 * (console transport) never pays for it.
 */
export class GmailApiTransport implements MailTransport {
  readonly name = 'gmail' as const;
  /** one Gmail client per impersonated mailbox */
  private readonly senders = new Map<string, Promise<GmailSender>>();
  private readonly fixed: GmailSender | null;

  constructor(
    private readonly config: MailConfig,
    sender?: GmailSender,
  ) {
    this.fixed = sender ?? null;
  }

  private client(subject: string): Promise<GmailSender> {
    if (this.fixed) return Promise.resolve(this.fixed);
    let client = this.senders.get(subject);
    if (!client) {
      client = (async () => {
        const account = this.config.serviceAccount;
        if (!account) throw new Error('Gmail transport has no service account configured');
        const { google } = await import('googleapis');
        const auth = new google.auth.JWT({
          email: account.email,
          key: account.privateKey,
          scopes: [GMAIL_SEND_SCOPE],
          subject,
        });
        const gmail = google.gmail({ version: 'v1', auth });
        return {
          send: async (raw: string) => {
            const res = await gmail.users.messages.send({ userId: 'me', requestBody: { raw } });
            return { id: res.data.id };
          },
        };
      })();
      // A failed set-up must not be cached forever.
      client.catch(() => this.senders.delete(subject));
      this.senders.set(subject, client);
    }
    return client;
  }

  async send(mail: OutgoingMail): Promise<SendResult> {
    const raw = toBase64Url(await buildMime(mail));
    const result = await (await this.client(mail.fromAddress)).send(raw);
    return { messageId: result.id ?? 'unknown' };
  }
}
