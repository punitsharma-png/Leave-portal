// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET as getTemplate } from './template/route';
import { POST as previewUpload } from './upload/preview/route';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Next.js holiday file route handlers', () => {
  it('returns 400 when upload preview has no file field', async () => {
    const form = new FormData();
    form.append('year', '2026');
    const req = new NextRequest('http://localhost:5173/api/holidays/upload/preview', {
      method: 'POST',
      body: form,
    });
    const res = await previewUpload(req);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { message: string };
    expect(body.message).toMatch(/csv or \.xlsx/i);
  });

  it('forwards multipart file upload, year, mode, and cookies to the backend API', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ year: 2026, mode: 'add', rows: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const form = new FormData();
    form.append(
      'file',
      new File(['date,name\n2026-01-26,Republic Day'], 'holidays.csv', { type: 'text/csv' }),
    );
    form.append('year', '2026');
    form.append('mode', 'add');

    const req = new NextRequest('http://localhost:5173/api/holidays/upload/preview', {
      method: 'POST',
      headers: { cookie: 'access_token=abc; has_session=1' },
      body: form,
    });

    const res = await previewUpload(req);
    expect(res.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe('http://localhost:3000/api/holidays/upload/preview');
    expect(init?.method).toBe('POST');
    expect((init?.headers as Headers).get('cookie')).toBe('access_token=abc; has_session=1');
    const forwardedBody = init?.body as FormData;
    expect(forwardedBody.get('year')).toBe('2026');
    expect(forwardedBody.get('mode')).toBe('add');
    const forwardedFile = forwardedBody.get('file');
    expect(forwardedFile).toBeInstanceOf(File);
    expect((forwardedFile as File).name).toBe('holidays.csv');
  });

  it('forwards binary template downloads with Content-Disposition and Content-Type', async () => {
    const payload = new Uint8Array([80, 75, 3, 4]);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(payload, {
        status: 200,
        headers: {
          'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'content-disposition': 'attachment; filename="holiday-template-2026.xlsx"',
        },
      }),
    );

    const req = new NextRequest(
      'http://localhost:5173/api/holidays/template?format=xlsx&year=2026',
      { headers: { cookie: 'access_token=abc' } },
    );

    const res = await getTemplate(req);
    expect(res.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledWith(
      'http://localhost:3000/api/holidays/template?format=xlsx&year=2026',
      expect.objectContaining({ method: 'GET', cache: 'no-store' }),
    );
    expect(res.headers.get('content-disposition')).toBe(
      'attachment; filename="holiday-template-2026.xlsx"',
    );
    expect(res.headers.get('content-type')).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(payload);
  });
});
