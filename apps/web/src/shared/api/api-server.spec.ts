// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock('next/headers', () => ({ headers: async () => request.headers }));

import { callApi } from './api-server';

const SECRET = 'bff-secret-for-the-tests-only';
let fetched: { url: string; init: RequestInit }[];
let logged: string[];

beforeEach(() => {
  fetched = [];
  logged = [];
  request.headers = new Headers({ 'x-real-ip': '198.51.100.23', 'x-forwarded-for': '6.6.6.6' });
  vi.stubEnv('VERCEL', '1');
  vi.stubEnv('BFF_SHARED_SECRET', SECRET);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: URL, init: RequestInit) => {
      fetched.push({ url: String(url), init });
      return new Response('{}', { status: 200 });
    }),
  );
  for (const method of ['log', 'warn', 'error', 'info'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(' ')));
  }
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const sent = () => new Headers(fetched[0]!.init.headers);

describe('callApi, for the API’s per-address limits', () => {
  it('sends the secret and the browser’s address as Vercel wrote it — never x-forwarded-for', async () => {
    // Every route of the web server that calls the API: the demo too, which every visitor shares.
    const paths = ['/auth/login', '/auth/refresh', '/auth/logout/session', '/auth/switch', '/auth/accept-invitation', '/auth/accept-invitation/existing-account', '/auth/demo'];
    for (const path of paths) {
      await callApi(path, { method: 'POST', body: '{}' });
    }

    expect(fetched.map((call) => new URL(call.url).pathname)).toEqual(paths);
    for (const call of fetched) {
      const headers = new Headers(call.init.headers);
      expect(headers.get('x-chantia-bff')).toBe(SECRET);
      expect(headers.get('x-chantia-client-ip')).toBe('198.51.100.23');
      expect(headers.get('content-type')).toBe('application/json');
    }
  });

  it('lets no caller set, change or forward an x-chantia- header', async () => {
    await callApi('/auth/login', {
      method: 'POST',
      body: '{}',
      headers: { 'x-chantia-client-ip': '1.1.1.1', 'X-Chantia-Bff': 'forged', 'x-chantia-other': 'x', authorization: 'Bearer kept' },
    });

    expect(sent().get('x-chantia-client-ip')).toBe('198.51.100.23');
    expect(sent().get('x-chantia-bff')).toBe(SECRET);
    expect(sent().get('x-chantia-other')).toBeNull();
    expect(sent().get('authorization')).toBe('Bearer kept');
  });

  it('sends no address off Vercel, nor without a secret — only what was sent before', async () => {
    vi.stubEnv('VERCEL', '');
    await callApi('/auth/refresh', { method: 'POST', body: '{}' });
    vi.stubEnv('VERCEL', '1');
    vi.stubEnv('BFF_SHARED_SECRET', '');
    await callApi('/auth/refresh', { method: 'POST', body: '{}' });

    for (const call of fetched) {
      const names = [...new Headers(call.init.headers).keys()];
      expect(names.filter((name) => name.startsWith('x-chantia-'))).toEqual([]);
    }
  });

  it('sends no address when Vercel wrote none', async () => {
    request.headers = new Headers();
    await callApi('/auth/demo', { method: 'POST', body: '{}' });

    expect(sent().get('x-chantia-client-ip')).toBeNull();
    expect(sent().get('x-chantia-bff')).toBeNull();
  });

  it('calls the API’s own origin only: a path without its leading /, or another host, is refused before any request', async () => {
    for (const path of ['auth/login', '//evil.test/auth/login', 'https://evil.test/auth/login', '/\\evil.test/x', '/\t/evil.test/x', '/\n/evil.test/x']) {
      await expect(callApi(path)).rejects.toThrow();
    }
    expect(fetched).toHaveLength(0);
  });

  it('sends one Content-Type: a route’s own replaces the default, whatever its case', async () => {
    await callApi('/auth/login', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json; charset=utf-8' } });

    expect(sent().get('content-type')).toBe('application/json; charset=utf-8');
  });

  it('never follows a redirect — the secret stays with the API', async () => {
    await callApi('/auth/logout/session', { method: 'POST', body: '{}' });
    expect(fetched[0]!.init.redirect).toBe('error');
  });

  it('writes the secret nowhere, a refusal included', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ message: 'Too many' }), { status: 429 }));
    const refused = await callApi('/auth/login', { method: 'POST', body: '{}' }).catch((error: Error) => error);

    expect(String((refused as Error).message)).not.toContain(SECRET);
    expect(JSON.stringify(refused)).not.toContain(SECRET);
    expect(logged.join('\n')).not.toContain(SECRET);
  });
});
