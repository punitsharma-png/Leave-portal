import { type NextRequest, NextResponse } from 'next/server';
import {
  badGatewayResponse,
  buildUpstreamHeaders,
  getBackendApiUrl,
  toProxyResponse,
} from '@/lib/backend-proxy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ALLOWED_KINDS = new Set(['leave-summary', 'attendance']);

/** Proxies CSV/XLSX HR/Payroll report downloads from the NestJS backend. */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ kind: string }> },
): Promise<NextResponse> {
  const { kind } = await context.params;
  if (!ALLOWED_KINDS.has(kind)) {
    return NextResponse.json({ message: 'Unknown report type' }, { status: 404 });
  }
  const path = `/api/reports/${kind}`;
  try {
    const upstream = await fetch(`${getBackendApiUrl()}${path}${request.nextUrl.search}`, {
      method: 'GET',
      headers: buildUpstreamHeaders(request),
      cache: 'no-store',
    });
    return await toProxyResponse(upstream);
  } catch {
    return badGatewayResponse(path);
  }
}
