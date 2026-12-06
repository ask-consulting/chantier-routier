import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const seen = vi.hoisted(() => ({ token: undefined as string | undefined }));
vi.mock('./invitation-form', () => ({
  InvitationForm: ({ token }: { token: string }) => {
    seen.token = token;
    return null;
  },
}));

import { InvitationFromLink, readInvitationToken } from './invitation-from-link';

const TOKEN = 'aB3xK9-qZ_7mN2pL5rT8vW1yC4';

afterEach(() => {
  cleanup();
  seen.token = undefined;
});

describe('reading the invitation’s token (#166)', () => {
  it('takes it from the fragment, or from the path of an older link', () => {
    expect(readInvitationToken(`#${TOKEN}`)).toBe(TOKEN);
    expect(readInvitationToken('', TOKEN)).toBe(TOKEN);
  });

  it('takes nothing that is not a token', () => {
    expect(readInvitationToken('')).toBeNull();
    expect(readInvitationToken('#short')).toBeNull();
    expect(readInvitationToken(`#${TOKEN}&next=/x`)).toBeNull();
    expect(readInvitationToken('', '../settings')).toBeNull();
  });
});

describe('the invitation page (#166)', () => {
  it('reads the token from the fragment, then wipes it from the address — and the history', async () => {
    window.history.pushState(null, '', `/invitation#${TOKEN}`);

    render(<InvitationFromLink />);

    await waitFor(() => expect(seen.token).toBe(TOKEN));
    expect(window.location.pathname).toBe('/invitation');
    expect(window.location.hash).toBe('');
    expect(window.location.href).not.toContain(TOKEN);
  });

  it('takes an older link over: the token from the path, the address wiped to /invitation', async () => {
    window.history.pushState(null, '', `/invitation/${TOKEN}`);

    render(<InvitationFromLink fromPath={TOKEN} />);

    await waitFor(() => expect(seen.token).toBe(TOKEN));
    expect(window.location.pathname).toBe('/invitation');
    expect(window.location.href).not.toContain(TOKEN);
  });

  it('survives a malformed fragment: no exception, the address wiped all the same, a dead link', async () => {
    window.history.pushState(null, '', '/invitation#%E0%A4%A');

    render(<InvitationFromLink />);

    await waitFor(() => expect(seen.token).toBe(''));
    expect(window.location.pathname).toBe('/invitation');
    expect(window.location.hash).toBe('');
  });

  it('answers a page with no token as a dead link', async () => {
    window.history.pushState(null, '', '/invitation');

    render(<InvitationFromLink />);

    await waitFor(() => expect(seen.token).toBe(''));
  });
});
