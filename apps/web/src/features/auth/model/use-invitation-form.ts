'use client';

import { useEffect, useState } from 'react';
import type { IInvitationPreview } from '@chantia/shared';
import { ApiError } from '@/shared/api/http-client';
import { previewInvitation, requestInvitationCode } from '../api/auth.api';
import { useSession } from './session-provider';

/** The minimum the API enforces. Quoted only to fill the rule message. */
export const MIN_PASSWORD_LENGTH = 10;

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
  | { kind: 'form'; key: 'mismatch' | 'expired' | 'existingRefused' | 'disabled' | 'codeRefused' | 'tooManyCodeTries' | 'nameRequired' };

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
  const [codeRequest, setCodeRequest] = useState<'idle' | 'sending' | 'sent' | 'tooMany'>('idle');

  const [preview, setPreview] = useState<IInvitationPreview | null>(null);
  const [invalid, setInvalid] = useState(false);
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
      .catch(() => {
        if (!abandoned) {
          setInvalid(true);
        }
      });

    return () => {
      abandoned = true;
    };
  }, [token]);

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
      // sent » when none was. Anything else reads as asked for.
      setCodeRequest(caught instanceof ApiError && caught.status === 429 ? 'tooMany' : 'sent');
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
        setErrors(codeRefused(caught) ?? toExistingErrors(caught));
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
      setErrors(codeRefused(caught) ?? toErrors(caught));
      setPending(false);
    }
  }

  return {
    preview,
    invalid,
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

function toErrors(caught: unknown): InvitationError[] {
  if (caught instanceof ApiError && caught.fields?.length) {
    return caught.fields.map((field) => ({
      kind: 'passwordRule',
      // The API sends `form.errors.password.minLength`; only the last segment
      // names the rule, and the component knows the namespace it lives in.
      code: field.code.split('.').pop() ?? 'minLength',
    }));
  }
  return [{ kind: 'form', key: 'expired' }];
}

/**
 * With an existing password, a wrong one and a dead link are both a 401 — and
 * are said together: the page has no business telling them apart, and the API
 * does not either beyond its wording.
 */
function toExistingErrors(caught: unknown): InvitationError[] {
  if (caught instanceof ApiError && caught.status === 403) {
    return [{ kind: 'form', key: 'disabled' }];
  }
  return [{ kind: 'form', key: 'existingRefused' }];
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
