import { registerAs } from '@nestjs/config';
import { readFileSync } from 'node:fs';

export type MailTransportName = 'gmail' | 'console';
const TRANSPORTS: readonly MailTransportName[] = ['gmail', 'console'];

export interface MailConfig {
  transport: MailTransportName;
  /** service account (Gmail API with domain-wide delegation); null with the console transport */
  serviceAccount: { email: string; privateKey: string } | null;
  /** the Workspace mailbox that sends (impersonated); only the display name varies per email */
  sender: string;
  /**
   * Send as each person: emails about a person (a request from Karan, a decision by HR) are sent
   * FROM that person's own mailbox when it is in this domain (e.g. "joulewise.com"), using the
   * same service account with domain-wide delegation. null = everything comes from `sender`.
   */
  sendAsDomain: string | null;
  /** default display name, e.g. "LeaveApp" ("Priya via LeaveApp") */
  fromName: string;
  /** public URL of the web app, for links in emails (no trailing slash) */
  appBaseUrl: string;
  /** BullMQ rate limit for the email queue; null = no limit (console transport only) */
  rateLimit: { max: number; windowMs: number } | null;
}

type Env = Record<string, string | undefined>;

const value = (env: Env, key: string): string | null => {
  const v = env[key];
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : null;
};

function positiveInt(env: Env, key: string): number | null {
  const raw = value(env, key);
  if (raw === null) return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`${key} must be a positive whole number`);
  return n;
}

function isEmail(v: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
}

/** The key from GOOGLE_PRIVATE_KEY (\n escapes allowed) or the JSON key file. Never logged. */
function serviceAccount(env: Env): { email: string; privateKey: string } | null {
  const file = value(env, 'GOOGLE_APPLICATION_CREDENTIALS');
  if (file) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      throw new Error(
        'GOOGLE_APPLICATION_CREDENTIALS must point to a readable service-account JSON key',
      );
    }
    const json = parsed as { client_email?: unknown; private_key?: unknown };
    if (typeof json.client_email !== 'string' || typeof json.private_key !== 'string') {
      throw new Error('The service-account key file has no client_email / private_key');
    }
    return { email: json.client_email, privateKey: json.private_key };
  }
  const email = value(env, 'GOOGLE_SERVICE_ACCOUNT_EMAIL');
  const key = value(env, 'GOOGLE_PRIVATE_KEY');
  if (!email || !key) return null;
  const privateKey = key.replace(/^"|"$/g, '').replace(/\\n/g, '\n');
  if (!privateKey.includes('PRIVATE KEY')) {
    throw new Error('GOOGLE_PRIVATE_KEY does not look like a private key (keep the \\n escapes)');
  }
  return { email, privateKey };
}

/** Parses and checks the mail settings; fails fast when MAIL_TRANSPORT=gmail is incomplete. */
export function parseMailEnv(env: Env): MailConfig {
  const transport = (value(env, 'MAIL_TRANSPORT') ?? 'console') as MailTransportName;
  if (!TRANSPORTS.includes(transport)) {
    throw new Error(`MAIL_TRANSPORT must be one of ${TRANSPORTS.join(', ')}`);
  }
  const appBaseUrl = (
    value(env, 'APP_BASE_URL') ??
    value(env, 'WEB_ORIGIN') ??
    'http://localhost:5173'
  ).replace(/\/+$/, '');
  try {
    new URL(appBaseUrl);
  } catch {
    throw new Error('APP_BASE_URL must be a URL such as https://leave.yourcompany.com');
  }
  const sender = value(env, 'GMAIL_SENDER');
  const rateMax = positiveInt(env, 'EMAIL_RATE_MAX');
  const windowMs = positiveInt(env, 'EMAIL_RATE_WINDOW_MS') ?? 60_000;
  const account = serviceAccount(env);
  const sendAsDomain = value(env, 'MAIL_SEND_AS_DOMAIN')?.toLowerCase().replace(/^@/, '') ?? null;
  if (
    sendAsDomain !== null &&
    !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(sendAsDomain)
  ) {
    throw new Error('MAIL_SEND_AS_DOMAIN must be a domain such as joulewise.com');
  }

  if (transport === 'gmail') {
    const missing = [
      account
        ? null
        : 'GOOGLE_SERVICE_ACCOUNT_EMAIL + GOOGLE_PRIVATE_KEY (or GOOGLE_APPLICATION_CREDENTIALS)',
      sender ? null : 'GMAIL_SENDER',
      value(env, 'APP_BASE_URL') ? null : 'APP_BASE_URL',
      rateMax ? null : 'EMAIL_RATE_MAX',
    ].filter((m): m is string => m !== null);
    if (missing.length > 0) {
      throw new Error(
        `MAIL_TRANSPORT=gmail needs: ${missing.join(', ')} (see docs/google-workspace-setup.md)`,
      );
    }
  }
  if (sender && !isEmail(sender)) throw new Error('GMAIL_SENDER must be an email address');

  return {
    transport,
    serviceAccount: transport === 'gmail' ? account : null,
    sender: sender ?? 'noreply@localhost',
    sendAsDomain,
    fromName: value(env, 'MAIL_FROM_NAME') ?? 'LeaveApp',
    appBaseUrl,
    rateLimit: rateMax ? { max: rateMax, windowMs } : null,
  };
}

export const mailConfig = registerAs('mail', (): MailConfig => parseMailEnv(process.env));
