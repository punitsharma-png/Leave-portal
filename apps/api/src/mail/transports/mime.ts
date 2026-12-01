import MailComposer from 'nodemailer/lib/mail-composer';
import { formatFrom, type OutgoingMail, STANDARD_HEADERS } from './mail-transport';

/** Builds the RFC 822 message: multipart/alternative with the plain-text and HTML parts. */
export async function buildMime(mail: OutgoingMail): Promise<Buffer> {
  const composer = new MailComposer({
    from: formatFrom(mail.fromName, mail.fromAddress),
    to: mail.to,
    bcc: mail.bcc,
    replyTo: mail.replyTo ?? undefined,
    subject: mail.subject,
    text: mail.text,
    html: mail.html,
    headers: STANDARD_HEADERS,
    textEncoding: 'quoted-printable',
  });
  // Gmail's API expects Bcc in the raw message; keep it (nodemailer drops it by default).
  const node = composer.compile();
  node.keepBcc = true;
  return new Promise((resolve, reject) => {
    node.build((error: Error | null, message: Buffer) =>
      error ? reject(error) : resolve(message),
    );
  });
}

/** base64url without padding, as users.messages.send wants it. */
export function toBase64Url(buffer: Buffer): string {
  return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
