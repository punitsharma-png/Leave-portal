// @vitest-environment node
import { NextRequest } from 'next/server';
import { config, proxy } from './proxy';

const at = (path: string, cookie?: string) =>
  proxy(
    new NextRequest(`http://localhost:5173${path}`, {
      headers: cookie ? { cookie } : {},
    }),
  );

describe('proxy (session check only)', () => {
  it('redirects signed-out visitors to /login, keeping the page and its filters', () => {
    const res = at('/approvals?status=PENDING&flag=WFH_LIMIT');
    expect(res.status).toBe(307);
    const url = new URL(res.headers.get('location') ?? '');
    expect(url.pathname).toBe('/login');
    expect(url.searchParams.get('next')).toBe('/approvals?status=PENDING&flag=WFH_LIMIT');
  });

  it('sends "/" to plain /login', () => {
    expect(new URL(at('/').headers.get('location') ?? '').search).toBe('');
  });

  it('lets the session marker and the public auth pages through', () => {
    expect(at('/dashboard', 'has_session=1').headers.get('location')).toBeNull();
    expect(at('/login').headers.get('location')).toBeNull();
    expect(at('/forgot-password').headers.get('location')).toBeNull();
    expect(at('/reset-password?token=abc').headers.get('location')).toBeNull();
  });

  it('never runs for the API proxy, Next internals or files', () => {
    // the matcher is a path pattern whose body is a plain regular expression
    const matcher = new RegExp(`^${config.matcher[0]}$`);
    expect(matcher.test('/dashboard')).toBe(true);
    for (const path of ['/api/auth/me', '/_next/static/x.js', '/favicon.ico', '/logo.png']) {
      expect(matcher.test(path)).toBe(false);
    }
  });
});
