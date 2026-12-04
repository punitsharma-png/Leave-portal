import { registerAs } from '@nestjs/config';
import { validateEnv } from './env.validation';

export interface PushConfig {
  /** false when no VAPID keys are set: subscribing is refused and nothing is sent */
  enabled: boolean;
  publicKey: string | null;
  privateKey: string | null;
  subject: string;
}

export const pushConfig = registerAs('push', (): PushConfig => {
  const env = validateEnv(process.env);
  return {
    enabled: env.VAPID_PUBLIC_KEY !== null && env.VAPID_PRIVATE_KEY !== null,
    publicKey: env.VAPID_PUBLIC_KEY,
    privateKey: env.VAPID_PRIVATE_KEY,
    subject: env.VAPID_SUBJECT,
  };
});
