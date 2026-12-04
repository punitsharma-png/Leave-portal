import { validateEnv } from './env.validation';

const BASE = {
  DATABASE_URL: 'postgresql://x',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
};

describe('VAPID environment', () => {
  it('push is off without keys, with a default contact', () => {
    const env = validateEnv(BASE);
    expect(env.VAPID_PUBLIC_KEY).toBeNull();
    expect(env.VAPID_PRIVATE_KEY).toBeNull();
    expect(env.VAPID_SUBJECT).toBe('mailto:admin@example.com');
  });

  it('accepts a full key pair and an https or mailto contact', () => {
    const env = validateEnv({
      ...BASE,
      VAPID_PUBLIC_KEY: 'pub',
      VAPID_PRIVATE_KEY: 'priv',
      VAPID_SUBJECT: 'https://leave.example.com',
    });
    expect(env.VAPID_PUBLIC_KEY).toBe('pub');
    expect(env.VAPID_SUBJECT).toBe('https://leave.example.com');
  });

  it('fails at startup on half a key pair or a bad contact', () => {
    expect(() => validateEnv({ ...BASE, VAPID_PUBLIC_KEY: 'pub' })).toThrow('Set both VAPID');
    expect(() => validateEnv({ ...BASE, VAPID_PRIVATE_KEY: 'priv' })).toThrow('Set both VAPID');
    expect(() => validateEnv({ ...BASE, VAPID_SUBJECT: 'admin@example.com' })).toThrow(
      'VAPID_SUBJECT must be',
    );
  });
});
