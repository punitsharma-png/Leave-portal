import { type NextRequest, NextResponse } from 'next/server';
import {
  badGatewayResponse,
  buildUpstreamHeaders,
  getBackendApiUrl,
  toProxyResponse,
} from '@/lib/backend-proxy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Proxies CSV/XLSX holiday template downloads from the NestJS backend, preserving
 * Content-Type, Content-Disposition attachment filename, and auth cookies.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const search = request.nextUrl.search;
  try {
    const upstream = await fetch(`${getBackendApiUrl()}/api/holidays/template${search}`, {
      method: 'GET',
      headers: buildUpstreamHeaders(request),
      cache: 'no-store',
    });
    return await toProxyResponse(upstream);
  } catch {
    return badGatewayResponse('/api/holidays/template');
  }
}
