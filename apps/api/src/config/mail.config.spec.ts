import { parseMailEnv } from './mail.config';

const KEY = '-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----\\n';
const gmail = {
  MAIL_TRANSPORT: 'gmail',
  GOOGLE_SERVICE_ACCOUNT_EMAIL: 'leave-mailer@project.iam.gserviceaccount.com',
  GOOGLE_PRIVATE_KEY: KEY,
  GMAIL_SENDER: 'noreply@example.com',
  APP_BASE_URL: 'https://leave.example.com/',
  EMAIL_RATE_MAX: '20',
};

describe('parseMailEnv', () => {
  it('defaults to the console transport with no Google credentials', () => {
    const cfg = parseMailEnv({ WEB_ORIGIN: 'http://localhost:5173' });
    expect(cfg.transport).toBe('console');
    expect(cfg.serviceAccount).toBeNull();
    expect(cfg.appBaseUrl).toBe('http://localhost:5173');
    expect(cfg.fromName).toBe('LeaveApp');
    expect(cfg.rateLimit).toBeNull();
  });

  it('reads a complete gmail setup and unescapes the key', () => {
    const cfg = parseMailEnv(gmail);
    expect(cfg.transport).toBe('gmail');
    expect(cfg.serviceAccount?.privateKey).toContain('\nabc\n');
    expect(cfg.appBaseUrl).toBe('https://leave.example.com');
    expect(cfg.rateLimit).toEqual({ max: 20, windowMs: 60_000 });
  });

  it('fails fast when gmail is missing a value, naming every missing one', () => {
    expect(() => parseMailEnv({ MAIL_TRANSPORT: 'gmail' })).toThrow(
      /GOOGLE_SERVICE_ACCOUNT_EMAIL.*GMAIL_SENDER.*APP_BASE_URL.*EMAIL_RATE_MAX/,
    );
    const { EMAIL_RATE_MAX: _drop, ...noRate } = gmail;
    expect(() => parseMailEnv(noRate)).toThrow(/EMAIL_RATE_MAX/);
  });

  it('reads the send-as domain (lower-case, without a leading @) and rejects a bad one', () => {
    expect(parseMailEnv({}).sendAsDomain).toBeNull();
    expect(parseMailEnv({ MAIL_SEND_AS_DOMAIN: '@Joulewise.com ' }).sendAsDomain).toBe(
      'joulewise.com',
    );
    for (const bad of ['joulewise', 'a b.com', 'x@joulewise.com', '.com']) {
      expect(() => parseMailEnv({ MAIL_SEND_AS_DOMAIN: bad })).toThrow(/MAIL_SEND_AS_DOMAIN/);
    }
  });

  it('rejects bad values without echoing the key', () => {
    expect(() => parseMailEnv({ MAIL_TRANSPORT: 'smtp' })).toThrow(/MAIL_TRANSPORT/);
    expect(() => parseMailEnv({ ...gmail, GMAIL_SENDER: 'nope' })).toThrow(/GMAIL_SENDER/);
    expect(() => parseMailEnv({ ...gmail, EMAIL_RATE_MAX: '-1' })).toThrow(/EMAIL_RATE_MAX/);
    let message = '';
    try {
      parseMailEnv({ ...gmail, GOOGLE_PRIVATE_KEY: 'secret-not-a-key' });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/GOOGLE_PRIVATE_KEY/);
    expect(message).not.toContain('secret-not-a-key');
  });
});
