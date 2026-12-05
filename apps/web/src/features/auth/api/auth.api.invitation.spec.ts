import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiFetch = vi.hoisted(() => vi.fn(async (_path: string, _config?: unknown) => ({})));
vi.mock('@/shared/api/http-client', () => ({ apiFetch, authFetch: vi.fn() }));

import { previewInvitation, requestInvitationCode } from './auth.api';

/** #145: the invitation's link travels in the body — an address ends up in every proxy's logs. */
describe('the invitation’s link, never in the address', () => {
  beforeEach(() => apiFetch.mockClear());

  it.each([
    ['the preview', () => previewInvitation('secret-link'), '/auth/invitation/preview'],
    ['the code', () => requestInvitationCode('secret-link'), '/auth/invitation/code'],
  ])('asks for %s with the token in the body', async (_what, call, path) => {
    await call();

    expect(apiFetch).toHaveBeenCalledWith(path, { method: 'POST', data: { token: 'secret-link' } });
    expect(JSON.stringify(apiFetch.mock.calls[0]?.[0])).not.toContain('secret-link');
  });
});
