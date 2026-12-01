import * as bcrypt from 'bcrypt';

/**
 * The one place passwords are hashed and checked. bcrypt with cost 12 (about a quarter of a
 * second per hash): slow enough to make guessing expensive, fast enough for a login. Raising the
 * cost later only needs this number: older hashes are upgraded the next time their owner signs in.
 */
export const BCRYPT_ROUNDS = 12;

/** Compared against when no account matches, so response time does not reveal which emails exist. */
const DUMMY_HASH = bcrypt.hashSync('timing-equaliser', BCRYPT_ROUNDS);

export function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, BCRYPT_ROUNDS);
}

/** Constant-work check: an unknown account (hash null) costs the same as a wrong password. */
export async function verifyPassword(plain: string, hash: string | null): Promise<boolean> {
  const matches = await bcrypt.compare(plain, hash ?? DUMMY_HASH);
  return hash !== null && matches;
}

/** True when the stored hash was made with a lower cost than today's (it is upgraded at login). */
export function needsRehash(hash: string): boolean {
  try {
    return bcrypt.getRounds(hash) < BCRYPT_ROUNDS;
  } catch {
    return false;
  }
}
