import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { authClient } from '@/shared/api/http-client';
import { refreshSession, signOut } from './auth.api';

/**
 * The session calls as the browser sends them: through axios's XHR adapter
 * and jsdom's real XMLHttpRequest, to a real HTTP server — no mock adapter,
 * which would never show what the browser drops on the way.
 */
interface Received {
  method: string;
  path: string;
  contentType: string | undefined;
  body: string;
}

const received: Received[] = [];
let server: Server;
let base: string;
let original: string | undefined;

const bodyOf = (request: IncomingMessage) =>
  new Promise<string>((resolve) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => resolve(body));
  });

beforeAll(async () => {
  server = createServer(async (request, response) => {
    // Another origin for jsdom: the browser asks first, as for any JSON call across origins.
    response.setHeader('Access-Control-Allow-Origin', request.headers.origin ?? '*');
    response.setHeader('Access-Control-Allow-Headers', 'content-type, authorization');
    response.setHeader('Access-Control-Allow-Methods', 'POST');
    // The session client sends its cookies: the answer must say they are welcome.
    response.setHeader('Access-Control-Allow-Credentials', 'true');
    if (request.method === 'OPTIONS') {
      response.writeHead(204).end();
      return;
    }
    received.push({ method: request.method ?? '', path: request.url ?? '', contentType: request.headers['content-type'], body: await bodyOf(request) });
    if (request.url?.endsWith('/refresh')) {
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ accessToken: 'a', expiresIn: 300, user: { id: 'u' }, currency: 'TND' }));
      return;
    }
    response.writeHead(204).end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/auth`;
  original = authClient.defaults.baseURL;
  authClient.defaults.baseURL = base;
});

afterAll(async () => {
  authClient.defaults.baseURL = original;
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  received.length = 0;
});

describe('the session calls, as the browser sends them', () => {
  it('announce JSON with a JSON body, even with nothing to say — renewal and sign-out', async () => {
    await refreshSession();
    await signOut();

    expect(received.map(({ method, path }) => `${method} ${path}`)).toEqual(['POST /api/auth/refresh', 'POST /api/auth/logout']);
    for (const request of received) {
      expect(request.contentType).toMatch(/^application\/json/);
      expect(request.body).toBe('{}');
    }
  });
});
