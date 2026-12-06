import { beforeEach, describe, expect, it, vi } from 'vitest';

const server = vi.hoisted(() => ({ callApi: vi.fn(), REFRESH_MAX_AGE: 60 }));
vi.mock('@/shared/api/api-server', () => server);

const cookie = vi.hoisted(() => ({ value: null as string | null, set: [] as string[] }));
vi.mock('@/shared/api/session-cookie', () => ({
  readRefreshToken: async () => cookie.value,
  setRefreshToken: async (token: string) => {
    cookie.set.push(token);
  },
}));

import { GET } from './route';

beforeEach(() => {
  server.callApi.mockReset();
  server.callApi.mockResolvedValue({ refreshToken: 'demo-refresh' });
  cookie.value = null;
  cookie.set = [];
});

describe('GET /demo', () => {
  it('opens the demonstration for a browser with no session, and lands on its worksites', async () => {
    const answer = await GET();
    expect(answer.status).toBe(303);
    expect(answer.headers.get('location')).toBe('/');
    expect(server.callApi).toHaveBeenCalledWith('/auth/demo', expect.objectContaining({ method: 'POST' }));
    expect(cookie.set).toEqual(['demo-refresh']);
  });

  it('keeps the session of someone signed in: the app opens, the cookie is not replaced, the API not asked', async () => {
    cookie.value = 'their-refresh';
    const answer = await GET();
    expect(answer.status).toBe(303);
    expect(answer.headers.get('location')).toBe('/');
    expect(server.callApi).not.toHaveBeenCalled();
    expect(cookie.set).toEqual([]);
  });

  it('sends to the sign-in page when this deployment has no demonstration', async () => {
    server.callApi.mockRejectedValue(new Error('no demo'));
    const answer = await GET();
    expect(answer.headers.get('location')).toBe('/login');
    expect(cookie.set).toEqual([]);
  });
});
