import { ConsoleTransport } from './console.transport';
import { GmailApiTransport, type GmailSender } from './gmail-api.transport';
import { formatFrom, type OutgoingMail } from './mail-transport';
import { buildMime, toBase64Url } from './mime';

const mail: OutgoingMail = {
  fromName: 'Priya "HR" Sharma via LeaveApp',
  fromAddress: 'noreply@example.com',
  to: ['karan@example.com'],
  bcc: ['a@example.com', 'b@example.com'],
  replyTo: 'hr@example.com',
  subject: 'Leave request: Karan, Casual leave, 10–11 Dec',
  text: 'Plain part',
  html: '<p>HTML part</p>',
};

function decodeBase64Url(raw: string): string {
  return Buffer.from(raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
}

describe('MIME message', () => {
  it('is multipart/alternative with both parts and the standard headers', async () => {
    const mime = (await buildMime(mail)).toString('utf8');
    expect(mime).toMatch(/Content-Type: multipart\/alternative/);
    expect(mime).toMatch(/Content-Type: text\/plain/);
    expect(mime).toMatch(/Content-Type: text\/html/);
    expect(mime).toContain('Auto-Submitted: auto-generated');
    expect(mime).toContain('Reply-To: hr@example.com');
    expect(mime).toMatch(/Bcc: a@example.com, b@example.com/);
    expect(mime).toContain('From: "Priya \\"HR\\" Sharma via LeaveApp" <noreply@example.com>');
  });

  it('encodes base64url without padding', () => {
    expect(toBase64Url(Buffer.from([0xfb, 0xff]))).toBe('-_8');
  });

  it('quotes the display name and strips line breaks (no header injection)', () => {
    expect(formatFrom('Evil\r\nBcc: x@y.z', 'noreply@example.com')).toBe(
      '"Evil Bcc: x@y.z" <noreply@example.com>',
    );
  });
});

describe('GmailApiTransport', () => {
  it('sends the raw MIME message and returns the Gmail message id', async () => {
    const sent: string[] = [];
    const fake: GmailSender = {
      send: (raw) => {
        sent.push(raw);
        return Promise.resolve({ id: 'gmail-123' });
      },
    };
    const transport = new GmailApiTransport(
      {
        transport: 'gmail',
        serviceAccount: { email: 'sa@x.iam.gserviceaccount.com', privateKey: 'k' },
        sender: 'noreply@example.com',
        sendAsDomain: null,
        fromName: 'LeaveApp',
        appBaseUrl: 'https://leave.example.com',
        rateLimit: { max: 10, windowMs: 1000 },
      },
      fake,
    );
    await expect(transport.send(mail)).resolves.toEqual({ messageId: 'gmail-123' });
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toMatch(/[+/=]/);
    expect(decodeBase64Url(sent[0] ?? '')).toContain('Subject: ');
  });
});

describe('ConsoleTransport and secrets', () => {
  const secretMail: OutgoingMail = {
    ...mail,
    subject: 'Reset your password',
    text: 'https://x/reset-password?token=SECRET',
    sensitive: true,
  };

  it('in production never prints or keeps an email that holds a secret link', async () => {
    const transport = new ConsoleTransport({ hideSensitive: true });
    await transport.send(secretMail);
    expect(transport.outbox).toHaveLength(0);
    await transport.send({ ...mail }); // an ordinary email is still recorded
    expect(transport.outbox).toHaveLength(1);
  });

  it('in development keeps it, so the link can be used without a mailbox', async () => {
    const transport = new ConsoleTransport();
    await transport.send(secretMail);
    expect(transport.outbox[0]?.text).toContain('SECRET');
  });
});

describe('ConsoleTransport', () => {
  it('works without any Google credentials and keeps an outbox', async () => {
    const transport = new ConsoleTransport();
    const result = await transport.send(mail);
    expect(result.messageId).toMatch(/^console-/);
    expect(transport.outbox).toHaveLength(1);
  });
});
