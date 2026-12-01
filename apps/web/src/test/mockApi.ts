import { vi } from 'vitest';
import { api } from '@/lib/api';

type Handler = (body?: unknown) => unknown;

/**
 * Routes api.get/post/patch/delete by URL prefix. Unmatched calls reject with a 404-like error
 * so a missing mock fails loudly instead of hanging.
 */
export function mockApi(routes: Record<string, Handler>) {
  const resolve = (method: string, url: string, body?: unknown) => {
    const key = Object.keys(routes)
      .filter((k) => {
        const [m, path] = k.split(' ');
        return m === method && url.startsWith(path);
      })
      .sort((a, b) => b.length - a.length)[0];
    if (!key) return Promise.reject(new Error(`No mock for ${method} ${url}`));
    try {
      return Promise.resolve({ data: routes[key](body) });
    } catch (error) {
      return Promise.reject(error);
    }
  };
  const spies = {
    get: vi.spyOn(api, 'get').mockImplementation((url: string) => resolve('GET', url) as never),
    post: vi
      .spyOn(api, 'post')
      .mockImplementation((url: string, body?: unknown) => resolve('POST', url, body) as never),
    patch: vi
      .spyOn(api, 'patch')
      .mockImplementation((url: string, body?: unknown) => resolve('PATCH', url, body) as never),
    delete: vi
      .spyOn(api, 'delete')
      .mockImplementation((url: string) => resolve('DELETE', url) as never),
  };
  return spies;
}
