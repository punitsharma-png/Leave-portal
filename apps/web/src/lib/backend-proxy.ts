import { NextRequest, NextResponse } from 'next/server';

const FORWARDED_REQUEST_HEADERS = ['cookie', 'authorization', 'user-agent', 'x-forwarded-for'];
const FORWARDED_RESPONSE_HEADERS = ['content-type', 'content-disposition', 'cache-control'];

/** Resolve the NestJS API origin used by server-side Next.js Route Handlers. */
export function getBackendApiUrl(): string {
  return (process.env.API_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
}

/** Copy auth and client context headers from an incoming NextRequest for an upstream fetch. */
export function buildUpstreamHeaders(request: NextRequest): Headers {
  const headers = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const host = request.headers.get('host');
  if (host) headers.set('x-forwarded-host', host);
  return headers;
}

/** Convert an upstream Response into a NextResponse preserving binary/JSON bodies and cookies. */
export async function toProxyResponse(upstream: Response): Promise<NextResponse> {
  const headers = new Headers();
  for (const name of FORWARDED_RESPONSE_HEADERS) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }
  const setCookies =
    typeof upstream.headers.getSetCookie === 'function' ? upstream.headers.getSetCookie() : [];
  for (const cookie of setCookies) {
    headers.append('set-cookie', cookie);
  }

  const body = await upstream.arrayBuffer();
  return new NextResponse(body, {
    status: upstream.status,
    headers,
  });
}

/** Consistent JSON error response when the NestJS backend cannot be reached. */
export function badGatewayResponse(path: string): NextResponse {
  return NextResponse.json(
    {
      statusCode: 502,
      error: 'Bad Gateway',
      message: 'Could not reach the backend API service.',
      path,
      timestamp: new Date().toISOString(),
    },
    { status: 502 },
  );
}
