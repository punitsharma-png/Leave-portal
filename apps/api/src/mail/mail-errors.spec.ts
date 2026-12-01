import { classifyFailure, describeFailure } from './mail-errors';

const http = (status: number, extra: Record<string, unknown> = {}) =>
  Object.assign(new Error(`Request failed with status ${status}`), {
    response: { status, data: {} },
    ...extra,
  });

describe('classifyFailure', () => {
  it('retries network errors, 429, 5xx and Google rate limits', () => {
    expect(
      classifyFailure(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })),
    ).toBe('retry');
    expect(classifyFailure(new Error('no response at all'))).toBe('retry');
    expect(classifyFailure(http(429))).toBe('retry');
    expect(classifyFailure(http(500))).toBe('retry');
    expect(classifyFailure(http(503))).toBe('retry');
    expect(classifyFailure(http(403, { errors: [{ reason: 'userRateLimitExceeded' }] }))).toBe(
      'retry',
    );
  });

  it('never retries an invalid message or recipient', () => {
    expect(classifyFailure(http(400))).toBe('permanent');
    expect(classifyFailure(http(404))).toBe('permanent');
  });

  it('flags auth / delegation problems', () => {
    expect(classifyFailure(http(401))).toBe('auth');
    expect(classifyFailure(http(403))).toBe('auth');
    expect(classifyFailure(new Error('invalid_grant: Invalid email or User ID'))).toBe('auth');
    expect(
      classifyFailure(
        new Error('unauthorized_client: Client is unauthorized to retrieve access tokens'),
      ),
    ).toBe('auth');
  });
});

describe('describeFailure', () => {
  it('keeps it short and never includes a key', () => {
    const key =
      '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC\n-----END PRIVATE KEY-----';
    const text = describeFailure(http(401, { message: `bad key ${key}` }));
    expect(text).toMatch(/^HTTP 401: bad key \[redacted key\]$/);
    expect(describeFailure(new Error('x'.repeat(2000))).length).toBeLessThanOrEqual(500);
  });
});
