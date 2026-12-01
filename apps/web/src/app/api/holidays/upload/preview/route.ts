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
 * Handles multipart holiday file uploads in Next.js App Router and forwards the FormData payload
 * (preserving filename, MIME type, and auth cookies) to the NestJS backend.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  let incoming: FormData;
  try {
    incoming = await request.formData();
  } catch {
    return NextResponse.json(
      {
        statusCode: 400,
        error: 'Bad Request',
        message: 'Invalid multipart/form-data payload.',
        path: '/api/holidays/upload/preview',
        timestamp: new Date().toISOString(),
      },
      { status: 400 },
    );
  }

  const file = incoming.get('file');
  if (!(file instanceof File)) {
    return NextResponse.json(
      {
        statusCode: 400,
        error: 'Bad Request',
        message: 'Choose a .csv or .xlsx file to upload',
        path: '/api/holidays/upload/preview',
        timestamp: new Date().toISOString(),
      },
      { status: 400 },
    );
  }

  const outbound = new FormData();
  outbound.append('file', file, file.name);
  for (const field of ['year', 'mode'] as const) {
    const value = incoming.get(field);
    if (typeof value === 'string') outbound.append(field, value);
  }

  try {
    const upstream = await fetch(`${getBackendApiUrl()}/api/holidays/upload/preview`, {
      method: 'POST',
      headers: buildUpstreamHeaders(request),
      body: outbound,
    });
    return await toProxyResponse(upstream);
  } catch {
    return badGatewayResponse('/api/holidays/upload/preview');
  }
}
