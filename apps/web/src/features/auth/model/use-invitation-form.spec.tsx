import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/shared/api/http-client';
import { useInvitationForm } from './use-invitation-form';

const previewInvitation = vi.hoisted(() => vi.fn());
const requestInvitationCode = vi.hoisted(() => vi.fn(async (_token: string) => {}));
vi.mock('../api/auth.api', () => ({ previewInvitation, requestInvitationCode }));

const session = vi.hoisted(() => ({
  acceptInvitation: vi.fn(async (_token: string, _password: string) => {}),
  acceptInvitationWithExistingAccount: vi.fn(async (_token: string, _email: string, _password: string) => {}),
}));
vi.mock('./session-provider', () => ({ useSession: () => session }));

/**
 * The invitation screen's decisions.
 *
 * Two properties are load-bearing and neither is visible in a screenshot: the
 * hook returns message *keys* rather than sentences — so a server message in
 * English never lands on an Arabic screen — and it surfaces every unmet password
 * rule at once, which is the whole reason the API sends them together.
 */

const PREVIEW = { firstName: 'Amine', lastName: 'Ben Salah', email: 'chef@chantier.fr' };
const SUBMIT = { preventDefault: vi.fn() } as unknown as React.FormEvent;

beforeEach(() => {
  vi.clearAllMocks();
  previewInvitation.mockResolvedValue(PREVIEW);
  session.acceptInvitation.mockResolvedValue(undefined);
});

describe('the preview', () => {
  it('greets the invitee by name once the link checks out', async () => {
    const { result } = renderHook(() => useInvitationForm('welcome'));

    await waitFor(() => expect(result.current.preview).toEqual(PREVIEW));
    expect(result.current.invalid).toBe(false);
  });

  /**
   * Failing early is the point: the alternative is an anonymous form that only
   * rejects after a password has been typed twice.
   */
  it('marks a dead link before anything is typed', async () => {
    previewInvitation.mockRejectedValue(new ApiError(401, 'Invalid invitation'));
    const { result } = renderHook(() => useInvitationForm('stale'));

    await waitFor(() => expect(result.current.invalid).toBe(true));
    expect(result.current.preview).toBeNull();
  });

  it.each([
    ['no network', new Error('offline')],
    ['a fault of the server', new ApiError(503, 'x')],
    ['too many tries', new ApiError(429, 'x')],
  ])('%s is not a dead link: read again on demand', async (_label, thrown) => {
    previewInvitation.mockRejectedValueOnce(thrown);
    const { result } = renderHook(() => useInvitationForm('welcome'));
    await waitFor(() => expect(result.current.unread).toBe(true));
    expect(result.current.invalid).toBe(false);
    act(() => result.current.readAgain());
    await waitFor(() => expect(result.current.preview).toEqual(PREVIEW));
    expect([result.current.unread, result.current.invalid]).toEqual([false, false]);
  });

  /**
   * A late answer to a token we have moved on from must not overwrite the
   * current one. Without the abandoned flag the screen would show the previous
   * invitee's name.
   */
  it('ignores an answer that arrives after the token changed', async () => {
    let settleFirst: (value: unknown) => void = () => {};
    previewInvitation.mockReturnValueOnce(new Promise((resolve) => (settleFirst = resolve)));
    previewInvitation.mockResolvedValueOnce({ ...PREVIEW, firstName: 'Yasmine' });

    const { result, rerender } = renderHook(({ token }) => useInvitationForm(token), {
      initialProps: { token: 'first' },
    });
    rerender({ token: 'second' });
    await waitFor(() => expect(result.current.preview?.firstName).toBe('Yasmine'));

    await act(async () => settleFirst({ ...PREVIEW, firstName: 'Amine' }));

    expect(result.current.preview?.firstName).toBe('Yasmine');
  });
});

/** The form once the invitation's preview is in: its name filled, as the page shows it. */
async function loaded() {
  const rendered = renderHook(() => useInvitationForm('welcome'));
  await waitFor(() => expect(rendered.result.current.preview).toEqual(PREVIEW));
  return rendered;
}

describe('submitting', () => {
  it('activates the account with the chosen password', async () => {
    const { result } = await loaded();

    act(() => result.current.setCode('042517'));
    act(() => result.current.setPassword('Correct-Horse-42!'));
    act(() => result.current.setConfirmation('Correct-Horse-42!'));
    await act(async () => await result.current.submit(SUBMIT));

    // The code sent to the invited address goes with it (#126).
    // With the name as the invitation gave it, untouched (#132).
    expect(session.acceptInvitation).toHaveBeenCalledWith('welcome', '042517', 'Correct-Horse-42!', {
      firstName: 'Amine',
      lastName: 'Ben Salah',
    });
  });

  it('sends the name as the person corrected it, trimmed (#132)', async () => {
    const { result } = await loaded();
    act(() => result.current.setFirstName('  Mohamed Amine '));
    act(() => result.current.setCode('042517'));
    act(() => result.current.setPassword('Correct-Horse-42!'));
    act(() => result.current.setConfirmation('Correct-Horse-42!'));
    await act(async () => await result.current.submit(SUBMIT));

    expect(session.acceptInvitation).toHaveBeenCalledWith('welcome', '042517', 'Correct-Horse-42!', {
      firstName: 'Mohamed Amine',
      lastName: 'Ben Salah',
    });
  });

  it('asks for a name rather than sending a blank one (#132)', async () => {
    const { result } = await loaded();
    act(() => result.current.setLastName('   '));
    act(() => result.current.setPassword('Correct-Horse-42!'));
    act(() => result.current.setConfirmation('Correct-Horse-42!'));
    await act(async () => await result.current.submit(SUBMIT));

    expect(session.acceptInvitation).not.toHaveBeenCalled();
    expect(result.current.errors).toEqual([{ kind: 'form', key: 'nameRequired' }]);
  });

  /** Caught here, so a typo never costs a round-trip nor burns the link. */
  it('catches a mistyped confirmation without calling the API', async () => {
    const { result } = await loaded();

    act(() => result.current.setPassword('Correct-Horse-42!'));
    act(() => result.current.setConfirmation('Correct-Horse-43!'));
    await act(async () => await result.current.submit(SUBMIT));

    expect(session.acceptInvitation).not.toHaveBeenCalled();
    expect(result.current.errors).toEqual([{ kind: 'form', key: 'mismatch' }]);
  });

  /**
   * The API returns every unmet rule at once so the person fixes their password
   * in one attempt. Keeping them all is what makes that worth doing.
   */
  it('surfaces every unmet password rule together', async () => {
    session.acceptInvitation.mockRejectedValue(
      new ApiError(400, 'Password does not meet the security policy', [
        { field: 'password', code: 'form.errors.password.minLength', message: 'too short' },
        { field: 'password', code: 'form.errors.password.uppercase', message: 'needs uppercase' },
      ]),
    );
    const { result } = await loaded();

    await act(async () => await result.current.submit(SUBMIT));

    expect(result.current.errors).toEqual([
      { kind: 'passwordRule', code: 'minLength' },
      { kind: 'passwordRule', code: 'uppercase' },
    ]);
  });

  /**
   * Only the last segment names the rule; the component owns the namespace it
   * lives under. Passing the whole key through would make the component look up
   * `form.errors.password.form.errors.password.minLength`.
   */
  it('keeps only the segment that names the rule', async () => {
    session.acceptInvitation.mockRejectedValue(
      new ApiError(400, 'nope', [
        { field: 'password', code: 'form.errors.password.common', message: 'too common' },
      ]),
    );
    const { result } = await loaded();

    await act(async () => await result.current.submit(SUBMIT));

    expect(result.current.errors).toEqual([{ kind: 'passwordRule', code: 'common' }]);
  });

  /**
   * Anything we cannot map falls back to `expired`, which is what an unusable
   * link is. The alternative — showing the server's message — puts an English
   * sentence on an Arabic screen.
   */
  it.each([
    ['a refusal carrying no field', new ApiError(401, 'Invalid invitation')],
    ['a refusal with an empty field list', new ApiError(400, 'nope', [])],
  ])('falls back to "expired" on %s', async (_label, thrown) => {
    session.acceptInvitation.mockRejectedValue(thrown);
    const { result } = await loaded();

    await act(async () => await result.current.submit(SUBMIT));

    expect(result.current.errors).toEqual([{ kind: 'form', key: 'expired' }]);
  });

  it.each([
    ['no network', new Error('offline'), 'noAnswer'],
    ['a fault of the server', new ApiError(502, 'x'), 'noAnswer'],
    ['an answer too late', new ApiError(408, 'x'), 'noAnswer'],
    ['too many tries', new ApiError(429, 'x'), 'tooMany'],
  ])('says nothing of the link on %s', async (_label, thrown, key) => {
    session.acceptInvitation.mockRejectedValue(thrown);
    session.acceptInvitationWithExistingAccount.mockRejectedValue(thrown);
    const { result } = await loaded();
    await act(async () => await result.current.submit(SUBMIT));
    expect(result.current.errors).toEqual([{ kind: 'form', key }]);
    act(() => result.current.setMode('existing'));
    await act(async () => await result.current.submit(SUBMIT));
    expect(result.current.errors).toEqual([{ kind: 'form', key }]);
  });

  it('a link refused after a send without an answer: the account may be ready', async () => {
    const dead = new ApiError(401, 'Invalid invitation');
    session.acceptInvitation.mockRejectedValueOnce(new Error('offline')).mockRejectedValue(dead);
    session.acceptInvitationWithExistingAccount.mockRejectedValue(dead);
    const { result } = await loaded();
    await act(async () => await result.current.submit(SUBMIT));
    await act(async () => await result.current.submit(SUBMIT));
    expect(result.current.errors).toEqual([{ kind: 'form', key: 'maybeReady' }]);
    act(() => result.current.setMode('existing'));
    await act(async () => await result.current.submit(SUBMIT));
    expect(result.current.errors).toEqual([{ kind: 'form', key: 'existingMaybeReady' }]);
  });

  it('lets the invitee try again after a refusal', async () => {
    session.acceptInvitation.mockRejectedValueOnce(new ApiError(400, 'nope', []));
    const { result } = await loaded();
    await act(async () => await result.current.submit(SUBMIT));
    expect(result.current.pending).toBe(false);

    await act(async () => await result.current.submit(SUBMIT));

    expect(result.current.errors).toEqual([]);
  });
});

describe('joining with the password one already has (PR 2b)', () => {
  async function existingMode() {
    const hook = renderHook(() => useInvitationForm('welcome'));
    await waitFor(() => expect(hook.result.current.preview).toEqual(PREVIEW));
    act(() => hook.result.current.setMode('existing'));
    act(() => hook.result.current.setCode('042517'));
    act(() => hook.result.current.setPassword('mon-mot-de-passe'));
    return hook;
  }

  it('starts on choosing a password — the page cannot know which way applies', async () => {
    const { result } = renderHook(() => useInvitationForm('welcome'));
    await waitFor(() => expect(result.current.preview).toEqual(PREVIEW));

    expect(result.current.mode).toBe('new');
  });

  it('sends the invitation’s own address back, with the password, and no confirmation asked', async () => {
    const { result } = await existingMode();

    await act(() => result.current.submit(SUBMIT));

    expect(session.acceptInvitationWithExistingAccount).toHaveBeenCalledWith('welcome', '042517', 'chef@chantier.fr', 'mon-mot-de-passe');
    expect(session.acceptInvitation).not.toHaveBeenCalled();
  });

  it('says « wrong password, or a dead link » together — never which', async () => {
    session.acceptInvitationWithExistingAccount.mockRejectedValueOnce(new ApiError(401, 'Invalid email or password'));
    const { result } = await existingMode();

    await act(() => result.current.submit(SUBMIT));

    expect(result.current.errors).toEqual([{ kind: 'form', key: 'existingRefused' }]);
    expect(result.current.pending).toBe(false);
  });

  it('says a deactivated account as such', async () => {
    session.acceptInvitationWithExistingAccount.mockRejectedValueOnce(new ApiError(403, 'deactivated'));
    const { result } = await existingMode();

    await act(() => result.current.submit(SUBMIT));

    expect(result.current.errors).toEqual([{ kind: 'form', key: 'disabled' }]);
  });

  it('forgets what was typed when the way changes', async () => {
    const { result } = await existingMode();

    act(() => result.current.setMode('new'));

    expect(result.current.password).toBe('');
    expect(result.current.errors).toEqual([]);
  });
});

describe('the code sent to the invited address (#126)', () => {
  it('asks for it on request, and only says where to look — whatever the API did', async () => {
    const { result } = renderHook(() => useInvitationForm('welcome'));
    await waitFor(() => expect(result.current.preview).toEqual(PREVIEW));
    expect(result.current.codeRequest).toBe('idle');

    await act(async () => await result.current.requestCode());

    expect(requestInvitationCode).toHaveBeenCalledWith('welcome');
    expect(result.current.codeRequest).toBe('sent');
  });

  it('says a refused code on its own, whichever way in — and keeps the rest as typed', async () => {
    session.acceptInvitation.mockRejectedValueOnce(
      new ApiError(401, 'This code is wrong or no longer valid', [{ field: 'code', code: 'invitation.errors.code', message: '' }]),
    );
    const { result } = renderHook(() => useInvitationForm('welcome'));
    await waitFor(() => expect(result.current.preview).toEqual(PREVIEW));
    act(() => result.current.setCode('000000'));
    act(() => result.current.setPassword('Correct-Horse-42!'));
    act(() => result.current.setConfirmation('Correct-Horse-42!'));

    await act(async () => await result.current.submit(SUBMIT));

    expect(result.current.errors).toEqual([{ kind: 'form', key: 'codeRefused' }]);
    expect(result.current.password).toBe('Correct-Horse-42!');
  });

  it('sends to the administrator once the address has had too many wrong codes', async () => {
    session.acceptInvitation.mockRejectedValueOnce(
      new ApiError(401, 'Too many tries', [{ field: 'code', code: 'invitation.errors.tooManyCodeTries', message: '' }]),
    );
    const { result } = renderHook(() => useInvitationForm('welcome'));
    await waitFor(() => expect(result.current.preview).toEqual(PREVIEW));
    act(() => result.current.setCode('123456'));
    act(() => result.current.setPassword('Correct-Horse-42!'));
    act(() => result.current.setConfirmation('Correct-Horse-42!'));

    await act(async () => await result.current.submit(SUBMIT));

    expect(result.current.errors).toEqual([{ kind: 'form', key: 'tooManyCodeTries' }]);
  });
});

describe('too many code requests on a link (#126)', () => {
  it('says so, rather than that a code was sent', async () => {
    requestInvitationCode.mockRejectedValueOnce(new ApiError(429, 'Too many attempts'));
    const { result } = renderHook(() => useInvitationForm('welcome'));
    await waitFor(() => expect(result.current.preview).toEqual(PREVIEW));

    await act(async () => await result.current.requestCode());

    expect(result.current.codeRequest).toBe('tooMany');
  });
});

describe('a code asked for without a network', () => {
  it('says there is no connection, or no answer; any refusal of the API but « too many » stays the same words', async () => {
    const { result } = renderHook(() => useInvitationForm('welcome'));
    await waitFor(() => expect(result.current.preview).toEqual(PREVIEW));
    for (const [thrown, said] of [
      [new Error('Network Error'), 'network'],
      [new ApiError(500, 'x'), 'unreachable'],
      [new ApiError(408, 'x'), 'unreachable'],
      [new ApiError(401, 'x'), 'sent'],
      [new ApiError(404, 'x'), 'sent'],
    ] as const) {
      requestInvitationCode.mockRejectedValueOnce(thrown);
      await act(async () => await result.current.requestCode());
      expect(result.current.codeRequest).toBe(said);
    }
  });
});
