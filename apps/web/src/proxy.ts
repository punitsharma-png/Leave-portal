import { type NextRequest, NextResponse } from 'next/server';

/** Set by the API next to the httpOnly JWT cookies (no secret in it). */
const SESSION_COOKIE = 'has_session';
const PUBLIC_AUTH_PATHS = new Set(['/login', '/forgot-password', '/reset-password']);

/**
 * Next.js 16 "proxy" (formerly middleware.ts). It only checks that the session marker exists and
 * sends signed-out visitors to /login?next=... . It never decides access: every permission check
 * happens in the NestJS guards, and an expired session is still handled by the client refresh.
 */
export function proxy(request: NextRequest): NextResponse {
  const { pathname, search } = request.nextUrl;
  const signedIn = request.cookies.has(SESSION_COOKIE);
  if (signedIn || PUBLIC_AUTH_PATHS.has(pathname)) return NextResponse.next();

  const url = request.nextUrl.clone();
  url.pathname = '/login';
  url.search = pathname === '/' ? '' : `?next=${encodeURIComponent(pathname + search)}`;
  return NextResponse.redirect(url);
}

export const config = {
  // Pages only: not the API proxy, Next internals or static files.
  // (Next requires a string literal here; "\\." is a literal dot, "\\w" a word character.)
  // Any path with a file extension is skipped, so the browser can fetch /manifest.webmanifest,
  // /icon-*.png, /apple-touch-icon.png and /favicon.ico without the login cookie, which the app
  // needs to be installable.
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico|.*\\.\\w+$).*)'],
};
