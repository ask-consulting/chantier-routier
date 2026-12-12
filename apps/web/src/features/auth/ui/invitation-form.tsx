'use client';

import { useTranslations } from 'next-intl';
import { Alert, AnswerAlert, Button, Card, CardBody, Field, Skeleton } from '@/shared/ui';
import { BrandIllustration, Logo } from '@/shared/brand';
import { DEFAULT_MIN_PASSWORD_LENGTH } from '@chantia/shared';
import { SlowAnswer } from './slow-answer';
import { useInvitationForm, type InvitationError } from '../model/use-invitation-form';

/**
 * Where an invitation link lands — markup only.
 *
 * The hook decides what failed; this file decides how it reads. That is the
 * whole of the split, and it is what lets the password rules be shown all at
 * once, in the reader's language, without the hook ever holding a sentence.
 */
export function InvitationForm({ token }: { token: string }) {
  const t = useTranslations('invitation');
  const {
    preview,
    invalid,
    unread,
    readAgain,
    mode,
    setMode,
    code,
    setCode,
    codeRequest,
    requestCode,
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
  } = useInvitationForm(token);

  if (invalid) {
    return (
      <div className="mx-auto flex w-full max-w-sm flex-col items-center gap-6 py-8">
        <Logo size={36} />
        <Alert tone="danger">{t('expired')}</Alert>
        <p className="text-center text-sm text-fg-muted">{t('expiredHelp')}</p>
      </div>
    );
  }

  if (unread) {
    return (
      <div className="mx-auto flex w-full max-w-sm flex-col items-center gap-6 py-8">
        <Logo size={36} />
        <Alert tone="signal">{t('unreachable')}</Alert>
        <Button onClick={readAgain}>{t('retry')}</Button>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-sm flex-col items-center gap-6 py-8">
      <Logo size={36} />
      <BrandIllustration size={180} />

      <Card className="w-full">
        <CardBody className="flex flex-col gap-4">
          {preview ? (
            <div>
              <h1 className="text-lg font-semibold tracking-tight">
                {t('greeting', { firstName: preview.firstName })}
              </h1>
              <p className="mt-1 text-sm text-fg-muted">
                {mode === 'new'
                  ? t('intro', { organization: preview.organizationName })
                  : t('introExisting', { organization: preview.organizationName })}
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <Skeleton className="h-6 w-2/3" />
              <Skeleton className="h-4 w-full" />
            </div>
          )}

          {errors.length > 0 && <ErrorList errors={errors} />}
          <SlowAnswer pending={!preview} />

          {/* The code sent to the invited address (#126): the link alone accepts nothing. */}
          <div className="flex flex-col gap-3 rounded-lg border border-border p-3">
            <p className="text-sm">{t('codeIntro', { email: preview?.email ?? '' })}</p>
            <Button
              type="button"
              variant="secondary"
              disabled={!preview || codeRequest === 'sending'}
              onClick={() => void requestCode()}
            >
              {codeRequest === 'idle' || codeRequest === 'network' || codeRequest === 'unreachable' ? t('sendCode') : t('sendCodeAgain')}
            </Button>
            {codeRequest === 'sent' && <p className="text-sm text-fg-muted">{t('codeSent')}</p>}
            {codeRequest === 'tooMany' && <Alert tone="danger">{t('codeTooMany')}</Alert>}
            {codeRequest === 'unreachable' && <Alert tone="danger">{t('unreachable')}</Alert>}
            {codeRequest === 'network' && <Alert tone="danger">{t('codeNetwork')}</Alert>}
            <Field
              label={t('code')}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              dir="ltr"
              disabled={!preview}
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))}
            />
          </div>

          {mode === 'existing' ? (
            <form onSubmit={submit} className="flex flex-col gap-4">
              {/* The invitation's address: the one the account signs in with. */}
              <Field label={t('email')} type="email" value={preview?.email ?? ''} readOnly disabled={!preview} dir="ltr" />
              <Field
                label={t('existingPassword')}
                type="password"
                autoComplete="current-password"
                required
                disabled={!preview}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
              <SlowAnswer pending={pending} />
              <Button type="submit" variant="primary" disabled={pending || !preview || code.length !== 6}>
                {pending ? t('joining') : t('join')}
              </Button>
            </form>
          ) : (
            <form onSubmit={submit} className="flex flex-col gap-4">
              {/* The name the company typed, to confirm or correct (#132): the person's own from now on. */}
              <p className="text-sm text-fg-muted">{t('nameIntro')}</p>
              <Field
                label={t('firstName')}
                autoComplete="given-name"
                required
                maxLength={100}
                disabled={!preview}
                value={firstName}
                onChange={(event) => setFirstName(event.target.value)}
              />
              <Field
                label={t('lastName')}
                autoComplete="family-name"
                required
                maxLength={100}
                disabled={!preview}
                value={lastName}
                onChange={(event) => setLastName(event.target.value)}
              />
              <Field
                label={t('choosePassword')}
                type="password"
                autoComplete="new-password"
                required
                disabled={!preview}
                hint={t('passwordHint')}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
              <Field
                label={t('confirmPassword')}
                type="password"
                autoComplete="new-password"
                required
                disabled={!preview}
                value={confirmation}
                onChange={(event) => setConfirmation(event.target.value)}
              />
              <SlowAnswer pending={pending} />
              <Button type="submit" variant="primary" disabled={pending || !preview || code.length !== 6}>
                {pending ? t('activating') : t('activate')}
              </Button>
            </form>
          )}

          {/* Both ways, always: the page cannot tell which one applies, and must not. */}
          <button
            type="button"
            className="self-center text-sm font-medium text-primary underline-offset-4 hover:underline"
            onClick={() => setMode(mode === 'new' ? 'existing' : 'new')}
          >
            {mode === 'new' ? t('haveAccount') : t('noAccount')}
          </button>
        </CardBody>
      </Card>
    </div>
  );
}

/**
 * The refusals, worded.
 *
 * Two namespaces because the two kinds of failure are written in two different
 * places: an unmet password rule is shared with every other password form, a
 * dead link belongs to this screen alone.
 */
function ErrorList({ errors }: { errors: InvitationError[] }) {
  const t = useTranslations('invitation');
  const tRules = useTranslations('form.errors.password');

  return (
    <AnswerAlert tone="danger" answer={errors}>
      <ul className="flex list-inside list-disc flex-col gap-0.5">
        {errors.map((error) => {
          const text =
            error.kind === 'passwordRule'
              ? tRules(error.code, { min: DEFAULT_MIN_PASSWORD_LENGTH })
              : t(error.key);
          return <li key={text}>{text}</li>;
        })}
      </ul>
    </AnswerAlert>
  );
}
