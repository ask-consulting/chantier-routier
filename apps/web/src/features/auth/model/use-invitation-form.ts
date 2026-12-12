'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { IInvitationPreview } from '@chantia/shared';
import { ApiError } from '@/shared/api/http-client';
import { savedNothing } from '@/shared/lib/request-id';
import { previewInvitation, requestInvitationCode } from '../api/auth.api';
import { useSession } from './session-provider';


/**
 * Why the activation was refused.
 *
 * Two shapes, because the two failures read from different message namespaces:
 *
 *   - `passwordRule` — one unmet rule, keyed under `form.errors.password.*`.
 *     The API returns **all** of them at once, so the person fixes their
 *     password in one attempt instead of discovering the rules one by one.
 *   - `form` — a problem with the form or the link itself, under `invitation.*`.
 *
 * Keys, never sentences: the component owns the wording. That also means a
 * server message in English never leaks onto an Arabic screen — anything we
 * cannot map falls back to `expired`, which is what an unusable link is.
 */
export type InvitationError =
  | { kind: 'passwordRule'; code: string }
  | { kind: 'form'; key: 'mismatch' | 'expired' | 'existingRefused' | 'disabled' | 'codeRefused' | 'tooManyCodeTries' | 'nameRequired' | 'tooMany' | 'noAnswer' | 'maybeReady' | 'existingMaybeReady' };

/**
 * The two ways in (PR 2b): choosing a password, or using the one already
 * held for Chantia. Both always offered — the page cannot know which applies,
 * and must not: whoever invited holds this link too.
 */
export type InvitationMode = 'new' | 'existing';

/**
 * Everything the invitation screen does that is not drawing.
 *
 * The preview call is what lets the page greet the person by name and fail early
 * on a dead link, instead of showing an anonymous form that only rejects after a
 * password has been typed twice.
 */
export function useInvitationForm(token: string) {
  const { acceptInvitation, acceptInvitationWithExistingAccount } = useSession();
  const [mode, setMode] = useState<InvitationMode>('new');
  /** The code sent to the invited address (#126), as typed. */
  const [code, setCode] = useState('');
  const [codeRequest, setCodeRequest] = useState<'idle' | 'sending' | 'sent' | 'tooMany' | 'network' | 'unreachable'>('idle');

  const [preview, setPreview] = useState<IInvitationPreview | null>(null);
  const [invalid, setInvalid] = useState(false);
  /** The link could not be read for now: it says nothing of the link itself. */
  const [unread, setUnread] = useState(false);
  const [reading, setReading] = useState(0);
  /** An acceptance left without an answer: it may have gone through, and a refusal after it says so. */
  const unsure = useRef(false);
  const [password, setPassword] = useState('');
  // The name the person confirms or corrects (#132), filled from the invitation.
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [errors, setErrors] = useState<InvitationError[]>([]);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let abandoned = false;
    previewInvitation(token)
      .then((found) => {
        // The token can change between renders; a late answer to a previous one
        // must not overwrite the current preview.
        if (!abandoned) {
          setPreview(found);
          setFirstName(found.firstName);
          setLastName(found.lastName);
        }
      })
      .catch((caught: unknown) => {
        if (abandoned) {
          return;
        }
        if (savedNothing(caught) && !(caught instanceof ApiError && caught.status === 429)) {
          setInvalid(true);
        } else {
          setUnread(true);
        }
      });

    return () => {
      abandoned = true;
    };
  }, [token, reading]);
  const readAgain = useCallback(() => {
    setUnread(false);
    setReading((times) => times + 1);
  }, []);

  /**
   * « Send me the code » (#126). The answer says nothing — sent or not, the
   * API answers alike — so the page only says where to look. Asking again is
   * allowed: the API keeps its own limits.
   */
  async function requestCode(): Promise<void> {
    setCodeRequest('sending');
    try {
      await requestInvitationCode(token);
      setCodeRequest('sent');
    } catch (caught) {
      // Too many requests on this link: said so, rather than « a code was
      // sent » when none was. No answer, or a fault of the server, says nothing of
      // the invitation either: said as well. Any other answer reads as asked for.
      setCodeRequest(!(caught instanceof ApiError) ? 'network' : !savedNothing(caught) ? 'unreachable' : caught.status === 429 ? 'tooMany' : 'sent');
    }
  }

  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (mode === 'existing') {
      if (!preview) {
        return;
      }
      setErrors([]);
      setPending(true);
      try {
        // The invitation's own address, sent back: attempts are counted against it.
        await acceptInvitationWithExistingAccount(token, code.trim(), preview.email, password);
      } catch (caught) {
        setErrors(codeRefused(caught) ?? noVerdict(caught) ?? toExistingErrors(caught, unsure.current));
        setPending(false);
      }
      return;
    }
    if (password !== confirmation) {
      setErrors([{ kind: 'form', key: 'mismatch' }]);
      return;
    }

    const name = { firstName: firstName.trim(), lastName: lastName.trim() };
    if (!name.firstName || !name.lastName) {
      setErrors([{ kind: 'form', key: 'nameRequired' }]);
      return;
    }

    setErrors([]);
    setPending(true);
    try {
      await acceptInvitation(token, code.trim(), password, name);
    } catch (caught) {
      setErrors(codeRefused(caught) ?? noVerdict(caught) ?? toErrors(caught, unsure.current));
      setPending(false);
    }
  }

  /** Too many tries, or no answer at all: neither says anything of the link, nor of the password. */
  function noVerdict(caught: unknown): InvitationError[] | null {
    if (!savedNothing(caught)) {
      unsure.current = true;
      return [{ kind: 'form', key: 'noAnswer' }];
    }
    return caught instanceof ApiError && caught.status === 429 ? [{ kind: 'form', key: 'tooMany' }] : null;
  }

  return {
    preview,
    invalid,
    unread,
    readAgain,
    mode,
    code,
    setCode,
    codeRequest,
    requestCode,
    setMode: (next: InvitationMode) => {
      setMode(next);
      setErrors([]);
      setPassword('');
      setConfirmation('');
    },
    firstName,
    setFirstName,
    lastName,
    setLastName,
    password,
    setPassword,
    confirmation,
    setConfirmation,
    errors,
    pending,
    submit,
  };
}

function toErrors(caught: unknown, unsure: boolean): InvitationError[] {
  if (caught instanceof ApiError && caught.fields?.length) {
    return caught.fields.map((field) => ({
      kind: 'passwordRule',
      // The API sends `form.errors.password.minLength`; only the last segment
      // names the rule, and the component knows the namespace it lives in.
      code: field.code.split('.').pop() ?? 'minLength',
    }));
  }
  // The link used up after a send without an answer: most likely by that very send.
  return [{ kind: 'form', key: unsure ? 'maybeReady' : 'expired' }];
}

/**
 * With an existing password, a wrong one and a dead link are both a 401 — and
 * are said together: the page has no business telling them apart, and the API
 * does not either beyond its wording.
 */
function toExistingErrors(caught: unknown, unsure: boolean): InvitationError[] {
  if (caught instanceof ApiError && caught.status === 403) {
    return [{ kind: 'form', key: 'disabled' }];
  }
  return [{ kind: 'form', key: unsure ? 'existingMaybeReady' : 'existingRefused' }];
}

/**
 * The code refused — wrong, expired or spent (#126) — or too many wrong codes
 * for this address today, where only the administrator can help: each said on
 * its own, whichever way in.
 */
function codeRefused(caught: unknown): InvitationError[] | null {
  if (!(caught instanceof ApiError)) {
    return null;
  }
  if (caught.fields?.some((field) => field.code === 'invitation.errors.tooManyCodeTries')) {
    return [{ kind: 'form', key: 'tooManyCodeTries' }];
  }
  return caught.fields?.some((field) => field.code === 'invitation.errors.code') ? [{ kind: 'form', key: 'codeRefused' }] : null;
}
