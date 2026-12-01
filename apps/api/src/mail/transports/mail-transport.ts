/** A fully rendered email, ready for a transport. */
export interface OutgoingMail {
  /** display name; the address is always the configured sender mailbox */
  fromName: string;
  fromAddress: string;
  to: string[];
  bcc: string[];
  replyTo: string | null;
  subject: string;
  text: string;
  html: string;
  /** carries a secret (a reset link): never printed or kept in memory in production */
  sensitive?: boolean;
}

export interface SendResult {
  /** the provider's id for the message (Gmail message id) */
  messageId: string;
}

/** Implemented by GmailApiTransport (production) and ConsoleTransport (development). */
export interface MailTransport {
  readonly name: 'gmail' | 'console';
  send(mail: OutgoingMail): Promise<SendResult>;
}

export const MAIL_TRANSPORT = Symbol('MAIL_TRANSPORT');

/** Headers every email carries (no auto-replies, no out-of-office loops). */
export const STANDARD_HEADERS: Record<string, string> = {
  'Auto-Submitted': 'auto-generated',
  'X-Auto-Response-Suppress': 'All',
};

/** `"Priya Sharma via LeaveApp" <noreply@company.com>`, quoting the display name safely. */
export function formatFrom(name: string, address: string): string {
  const safe = name
    .replace(/[\r\n]+/g, ' ')
    .replace(/(["\\])/g, '\\$1')
    .trim();
  return `"${safe}" <${address}>`;
}
