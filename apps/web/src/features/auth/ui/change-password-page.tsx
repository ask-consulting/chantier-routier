'use client';

import { useRef, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { Alert, AnswerAlert, Button, Card, CardBody, Field } from '@/shared/ui';
import { ApiError, SessionUnreachableError } from '@/shared/api/http-client';
import { savedNothing } from '@/shared/lib/request-id';
import { changePassword } from '../api/auth.api';
import { CHANGE_PASSWORD_ERRORS, DEFAULT_MIN_PASSWORD_LENGTH } from '@chantia/shared';
import { useSession } from '../model/session-provider';

/** What went wrong, as message keys: the screen's own, or one password rule the API names. */
type Failure = { key: 'currentWrong' | 'tooMany' | 'mismatch' | 'failed' | 'unreachable' } | { rule: string };

/**
 * « Changer mon mot de passe ». The API ends every session of the person on a
 * change — this browser's too — so the form says it before, and after the 204
 * signs out the ordinary way, to the sign-in screen that says the password
 * changed. The rules are checked by the API, which names those broken: the
 * page never carries the list of common passwords.
 */
export function ChangePasswordPage() {
  const t = useTranslations('changePassword');
  const tNav = useTranslations('settingsNav');
  const tRules = useTranslations('form.errors.password');
  const { signOut, leave, stay } = useSession();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [failure, setFailure] = useState<Failure | null>(null);
  const [pending, setPending] = useState(false);
  /** Set at once on a submit: a second one in the same frame finds it before any render. */
  const submitting = useRef(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting.current) {
      return;
    }
    setFailure(null);
    if (next !== confirmation) {
      setFailure({ key: 'mismatch' });
      return;
    }
    // Leaving from now: the API ends every session before it answers, and a
    // request of this page meeting that must not end it here as « expired ».
    // A plain call, not a query mutation: the passwords never sit in a cache.
    const ticket = leave();
    if (ticket === null) {
      return;
    }
    submitting.current = true;
    setPending(true);
    try {
      await changePassword({ currentPassword: current, newPassword: next });
    } catch (error) {
      if (!savedNothing(error)) {
        // No answer, or a fault on the way: the change may have gone through. Signed out all the
        // same, and told to try the new password first.
        await signOut({ notice: 'passwordUnsure' });
        return;
      }
      if (error instanceof ApiError && error.status === 401) {
        // Not a wrong password (that is a 400 on its field): the session itself
        // is over. It ends here too — nothing was changed, nothing to say.
        await signOut();
        return;
      }
      // Refused: nothing changed, the session goes on.
      stay(ticket);
      submitting.current = false;
      setPending(false);
      setNext('');
      setConfirmation('');
      setFailure(failureOf(error));
      return;
    }
    // Every session ended at the API: this one ends here too, and says why.
    await signOut({ notice: 'passwordChanged' });
  };

  return (
    <section className="flex max-w-xl flex-col gap-section">
      <h1 className="text-2xl font-semibold tracking-tight">{tNav('entry.password')}</h1>
      <Card>
        <CardBody>
          {/* POST, should the script ever not run: the passwords never go into the address. */}
          <form method="post" onSubmit={submit} className="flex flex-col gap-4">
            <Alert tone="signal">{t('everywhere')}</Alert>
            {failure && (
              <AnswerAlert tone="danger" answer={failure}>
                {'rule' in failure ? tRules(failure.rule, { min: DEFAULT_MIN_PASSWORD_LENGTH }) : t(failure.key)}
              </AnswerAlert>
            )}
            <Field
              label={t('current')}
              type="password"
              name="current-password"
              autoComplete="current-password"
              required
              value={current}
              onChange={(event) => setCurrent(event.target.value)}
            />
            <Field
              label={t('new')}
              type="password"
              name="new-password"
              autoComplete="new-password"
              required
              hint={t('rules', { min: DEFAULT_MIN_PASSWORD_LENGTH })}
              value={next}
              onChange={(event) => setNext(event.target.value)}
            />
            <Field
              label={t('confirm')}
              type="password"
              name="confirm-password"
              autoComplete="new-password"
              required
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
            />
            <Button type="submit" variant="primary" loading={pending} disabled={!current || !next || !confirmation}>
              {t('submit')}
            </Button>
          </form>
        </CardBody>
      </Card>
    </section>
  );
}

function failureOf(error: unknown): Failure {
  // Never sent: the session could not be renewed first. It is kept, and so is the password.
  if (error instanceof SessionUnreachableError) {
    return { key: 'unreachable' };
  }
  if (!(error instanceof ApiError)) {
    return { key: 'failed' };
  }
  if (error.status === 429) {
    return { key: 'tooMany' };
  }
  const codes = error.fields?.map((field) => field.code) ?? [];
  // The current password does not match: the form's error, on its field.
  if (codes.includes(CHANGE_PASSWORD_ERRORS.currentPasswordWrong)) {
    return { key: 'currentWrong' };
  }
  // `form.errors.password.minLength`: the rule is the last segment.
  const rule = codes.find((code) => code.startsWith('form.errors.password.'));
  return rule ? { rule: rule.slice('form.errors.password.'.length) } : { key: 'failed' };
}
