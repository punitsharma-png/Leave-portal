import { afterEach, describe, expect, it } from 'vitest';
import { api } from './api';

describe('api client FormData handling', () => {
  const originalAdapter = api.defaults.adapter;

  afterEach(() => {
    api.defaults.adapter = originalAdapter;
  });

  it('switches default application/json Content-Type to multipart/form-data when sending FormData', async () => {
    let seenContentType: unknown;
    api.defaults.adapter = async (config) => {
      seenContentType = config.headers?.get?.('Content-Type') ?? config.headers?.['Content-Type'];
      return {
        data: { ok: true },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      };
    };

    const form = new FormData();
    form.append('file', new File(['date,name'], 'holidays.csv', { type: 'text/csv' }));

    await api.post('/holidays/upload/preview', form);
    expect(seenContentType).toBe('multipart/form-data');
  });

  it('keeps application/json Content-Type for JSON payloads', async () => {
    let seenContentType: unknown;
    api.defaults.adapter = async (config) => {
      seenContentType = config.headers?.get?.('Content-Type') ?? config.headers?.['Content-Type'];
      return {
        data: { ok: true },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      };
    };

    await api.post('/holidays/upload/confirm', { year: 2026, mode: 'add', rows: [] });
    expect(seenContentType).toBe('application/json');
  });
});
