/**
 * The password rules, in one place (used by the reset link, the change flow and the Admin's
 * create / reset). The minimum length is the `passwordMinLength` setting; the rest is fixed.
 */
export interface PasswordContext {
  /** the account's email: a password may not be the email address */
  email: string;
  minLength: number;
}

/** bcrypt ignores everything after 72 bytes, so a longer password would be silently truncated. */
export const MAX_PASSWORD_BYTES = 72;

/** What is wrong with a candidate password; empty when it is acceptable. */
export function passwordProblems(password: string, ctx: PasswordContext): string[] {
  const problems: string[] = [];
  if (password.length < ctx.minLength) problems.push(`Use at least ${ctx.minLength} characters`);
  if (Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_BYTES) {
    problems.push(`Use at most ${MAX_PASSWORD_BYTES} characters`);
  }
  if (!/\p{L}/u.test(password)) problems.push('Include at least one letter');
  if (!/\d/.test(password)) problems.push('Include at least one number');
  if (password.trim().toLowerCase() === ctx.email.trim().toLowerCase()) {
    problems.push('Do not use your email address as your password');
  }
  return problems;
}

/** The same rules as one readable sentence, for hints and error messages. */
export function passwordRulesText(minLength: number): string {
  return `At least ${minLength} characters, with at least one letter and one number, and not your email address.`;
}
