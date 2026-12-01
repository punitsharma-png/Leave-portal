import * as bcrypt from 'bcrypt';
import { BCRYPT_ROUNDS, hashPassword, needsRehash, verifyPassword } from './password';

describe('password helper', () => {
  it('hashes with bcrypt at cost 12 or higher, never storing the password', async () => {
    const hash = await hashPassword('Sup3r-secret');
    expect(BCRYPT_ROUNDS).toBeGreaterThanOrEqual(12);
    expect(bcrypt.getRounds(hash)).toBe(BCRYPT_ROUNDS);
    expect(hash).not.toContain('Sup3r-secret');
    expect(hash.startsWith('$2')).toBe(true);
  });

  it('salts every hash (the same password never gives the same hash)', async () => {
    expect(await hashPassword('Same-pass1')).not.toBe(await hashPassword('Same-pass1'));
  });

  it('verifies a right password, rejects a wrong one, and rejects an unknown account', async () => {
    const hash = await hashPassword('Right-pass1');
    expect(await verifyPassword('Right-pass1', hash)).toBe(true);
    expect(await verifyPassword('Wrong-pass1', hash)).toBe(false);
    expect(await verifyPassword('Right-pass1', null)).toBe(false);
  });

  it('spends comparable time on an unknown account and on a wrong password', async () => {
    const hash = await hashPassword('Right-pass1');
    const time = async (fn: () => Promise<unknown>) => {
      const start = process.hrtime.bigint();
      await fn();
      return Number(process.hrtime.bigint() - start) / 1e6;
    };
    const wrong = await time(() => verifyPassword('Wrong-pass1', hash));
    const unknown = await time(() => verifyPassword('Wrong-pass1', null));
    // Both run one cost-12 bcrypt compare: neither is "instant".
    expect(unknown).toBeGreaterThan(wrong / 4);
  });

  it('flags older, cheaper hashes for an upgrade at the next login', async () => {
    const old = await bcrypt.hash('Old-pass1', 10);
    expect(needsRehash(old)).toBe(true);
    expect(needsRehash(await hashPassword('New-pass1'))).toBe(false);
    expect(needsRehash('not a bcrypt hash')).toBe(false);
  });
});
