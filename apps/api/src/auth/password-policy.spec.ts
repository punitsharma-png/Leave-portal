import { passwordProblems, passwordRulesText } from './password-policy';

const ctx = { email: 'asha@joulewise.com', minLength: 8 };

describe('passwordProblems', () => {
  it('accepts a password that meets every rule', () => {
    expect(passwordProblems('Maple-tree-42', ctx)).toEqual([]);
    expect(passwordProblems('abcdefg1', ctx)).toEqual([]);
  });

  it('follows the configured minimum length', () => {
    expect(passwordProblems('abc1234', ctx)).toEqual(['Use at least 8 characters']);
    expect(passwordProblems('abc12345678', { ...ctx, minLength: 12 })).toEqual([
      'Use at least 12 characters',
    ]);
  });

  it('needs a letter and a number', () => {
    expect(passwordProblems('12345678', ctx)).toEqual(['Include at least one letter']);
    expect(passwordProblems('abcdefgh', ctx)).toEqual(['Include at least one number']);
    expect(passwordProblems('Passwörd1', ctx)).toEqual([]); // non-ASCII letters count
  });

  it('refuses the email address itself, in any case', () => {
    const withDigit = { ...ctx, email: 'asha7@joulewise.com' };
    expect(passwordProblems('ASHA7@joulewise.com', withDigit)).toEqual([
      'Do not use your email address as your password',
    ]);
  });

  it('refuses what bcrypt would silently cut off (over 72 bytes)', () => {
    expect(passwordProblems('a1' + 'x'.repeat(71), ctx)).toEqual(['Use at most 72 characters']);
    expect(passwordProblems('a1' + 'x'.repeat(70), ctx)).toEqual([]);
    // multi-byte characters count by bytes, not by characters
    expect(passwordProblems('é1' + 'é'.repeat(36), ctx)).toEqual(['Use at most 72 characters']);
  });

  it('lists every problem at once', () => {
    expect(passwordProblems('abc', ctx)).toEqual([
      'Use at least 8 characters',
      'Include at least one number',
    ]);
  });

  it('describes the rules for the UI', () => {
    expect(passwordRulesText(10)).toBe(
      'At least 10 characters, with at least one letter and one number, and not your email address.',
    );
  });
});
