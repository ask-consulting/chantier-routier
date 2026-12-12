'use client';

import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useRequestId } from '@/shared/lib/request-id';
import { HseEventKind, HseSeverity, Permission, siteToday, type IHseEvent } from '@chantia/shared';
import { cn } from '@/shared/lib/cn';
import { toldApart } from '@/shared/lib/told-apart';
import { intlLocale, type Locale } from '@/shared/i18n/config';
import { Alert, Button, Checkbox, Field, Select, Skeleton } from '@/shared/ui';
import { usePermission } from '@/features/auth';
import { useCorrectHseEvent, useCreateHseEvent, useHseTeam } from '../api/hse.queries';
import {
  correctionBody,
  correctionProblems,
  correctionTeam,
  draftOf,
  hseBody,
  isolate,
  hseDraftProblems,
  hseRefusals,
  siteInputValue,
  instantOf,
  awayFromSite,
  type HseDraft,
  type HseFormProblem,
  type HseTeamMember,
  problemLimit,
} from '../model/hse-form';

const SEVERITIES = Object.values(HseSeverity);

/** A labelled text area, wired as `Field` wires an input: the hint and the error announced. */
export function TextArea({ label, hint, error, value, onChange, rows = 3 }: { label: string; hint?: ReactNode; error?: ReactNode; value: string; onChange: (value: string) => void; rows?: number }) {
  const id = useId();
  const described = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-fg">
        {label}
      </label>
      <textarea
        id={id}
        dir="auto"
        rows={rows}
        value={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={described}
        onChange={(event) => onChange(event.target.value)}
        className={cn('rounded-control border bg-surface-raised px-3 py-2 text-sm', error ? 'border-danger' : 'border-border-strong')}
      />
      {error ? (
        <p id={`${id}-error`} className="text-xs text-danger">
          {error}
        </p>
      ) : (
        hint && (
          <p id={`${id}-hint`} className="text-xs text-fg-muted">
            {hint}
          </p>
        )
      )}
    </div>
  );
}

/**
 * Report an accident or a near miss (docs/36 §2), from the web. The victims
 * are picked from the worksite's team — never typed (docs/36 §5); a near miss
 * has none, and no severity. Photos are the phone's for now: `hse_photo` is
 * not uploadable until the API claims it.
 *
 * The workers a report may name: `GET …/hse-events/team` (`IHseTeamMember`),
 * read under `hse:report` alone while the form is open — never the roll
 * call, which asks `timesheet:read`. Unread, an accident cannot be reported;
 * a near miss still can.
 *
 * `correcting`: a report read whole (`correctable`), corrected under
 * `hse:manage` — the whole report again, with why, on the clock of its
 * reporting; its own victims stay offered, even off today's roll call.
 */
export function HseReportForm({
  worksiteId,
  onDone,
  correcting,
}: {
  worksiteId: string;
  onDone: () => void;
  correcting?: IHseEvent;
}) {
  const t = useTranslations('hse.form');
  const tCommon = useTranslations('common');
  const locale = useLocale() as Locale;
  const kinds = useTranslations('hse.kind');
  const severities = useTranslations('hse.severity');
  // Kept after a cut or a 5xx — sent again, it is the same report; renewed after a refusal.
  const { requestId, afterFailure } = useRequestId();
  // The date only bounds the asking: the API answers who is assigned now (docs/36 §5.8).
  // Never the accident's own day: past the limit, it would be refused. A corrector may not hold the route's right: not asked then.
  const reports = usePermission(Permission.HSE_REPORT, worksiteId);
  const read = useHseTeam(worksiteId, siteToday(new Date()), reports);
  // Still being read (`undefined`): no victim can be picked yet, so an accident is held by the victims' own rule.
  const teamRead: readonly HseTeamMember[] | null | undefined = read.isSuccess ? read.data : read.isError || !reports ? null : undefined;
  // A correction offers the report's own victims too, whatever the read.
  const team = correcting ? correctionTeam(teamRead ?? null, correcting) : teamRead;
  const [reason, setReason] = useState('');
  const [draft, setDraft] = useState<HseDraft>(() => correcting ? draftOf(correcting) : ({
    kind: HseEventKind.ACCIDENT,
    occurredAt: siteInputValue(new Date()),
    place: '',
    description: '',
    victims: [],
    severity: null,
    immediateActions: '',
  }));
  const [tried, setTried] = useState(false);
  const create = useCreateHseEvent(worksiteId);
  const correct = useCorrectHseEvent(worksiteId, correcting?.id ?? '');
  const sending = correcting ? correct : create;
  const problemsOf = (current: HseDraft) => (correcting ? correctionProblems(current, correcting, reason) : hseDraftProblems(current, new Date()));
  // A correction keeps the clock of the reporting: never after it (docs/36 §7).
  const latest = siteInputValue(correcting ? new Date(correcting.reportedAt) : new Date());
  const set = (patch: Partial<HseDraft>) => setDraft((current) => ({ ...current, ...patch }));

  const local = tried ? problemsOf(draft) : [];
  const fromApi: HseFormProblem[] = hseRefusals(sending.error).map((one) => ({ field: (one.field ?? 'form') as HseFormProblem['field'], key: one.key }));
  const problems = local.length > 0 ? local : fromApi;
  const errorOf = (field: HseFormProblem['field']) => {
    const problem = problems.find((one) => one.field === field);
    return problem ? t(`errors.${problem.key}`, problemLimit(problem.key)) : undefined;
  };
  const accident = draft.kind === HseEventKind.ACCIDENT;
  // A correction whose team cannot be read and which names nobody: « choose who was hurt » cannot be done here.
  const nobodyToPick = correcting !== undefined && teamRead === null && !correcting.victims?.length;
  const victimsError = nobodyToPick ? undefined : errorOf('victims');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    sending.reset();
    if (problemsOf(draft).length > 0 || (accident && team === null)) {
      return;
    }
    if (correcting) {
      correct.mutate(correctionBody(draft, correcting, reason), { onSuccess: onDone });
      return;
    }
    create.mutate(hseBody(draft, requestId), { onSuccess: onDone, onError: afterFailure });
  };

  const unplaced = problems.filter((problem) => !['occurredAt', 'place', 'description', 'victims', 'severity', 'immediateActions', 'reason'].includes(problem.field));
  return (
    <form method="post" onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <fieldset className="flex flex-wrap gap-4">
        <legend className="mb-1.5 text-sm font-medium">{t('kind')}</legend>
        {[HseEventKind.ACCIDENT, HseEventKind.NEAR_MISS].map((kind) => (
          <label key={kind} className="flex items-center gap-2 text-sm">
            <input type="radio" name="hse-kind" checked={draft.kind === kind} onChange={() => set({ kind })} />
            {kinds(kind)}
          </label>
        ))}
      </fieldset>
      {/* The browser draws this field in its own language, not the app's: `lang` is honoured by some only, so the moment chosen is also written below in the app's. */}
      <Field
        label={t('occurredAt')}
        type="datetime-local"
        lang={locale}
        hint={[momentSaid(draft.occurredAt, locale), awayFromSite() ? t('siteTime') : null].filter(Boolean).join(' · ') || undefined}
        value={draft.occurredAt}
        max={latest}
        onChange={(event) => set({ occurredAt: event.target.value })}
        error={errorOf('occurredAt')}
      />
      <TextArea label={t('description')} hint={t('descriptionHint')} value={draft.description} onChange={(description) => set({ description })} error={errorOf('description')} rows={4} />
      {accident && (
        <>
          <fieldset className="flex flex-col gap-2" aria-describedby={victimsError ? 'hse-victims-error' : nobodyToPick ? 'hse-victims-nobody' : undefined}>
            <legend className="mb-1.5 text-sm font-medium">{t('victims')}</legend>
            {team === undefined ? (
              <Skeleton className="h-10" />
            ) : team === null ? (
              <Alert tone="signal">{t('teamUnreadable')}</Alert>
            ) : team.length === 0 && teamRead ? (
              <p className="text-sm text-fg-muted">{t('teamEmpty')}</p>
            ) : (
              team.map((member) => (
                <Checkbox
                  key={member.workerId}
                  label={member.qualification ? toldApart(member) : isolate(member.name)}
                  checked={draft.victims.includes(member.workerId)}
                  onChange={(event) =>
                    set({ victims: event.target.checked ? [...draft.victims, member.workerId] : draft.victims.filter((id) => id !== member.workerId) })
                  }
                />
              ))
            )}
            {team?.some((member) => member.alike && draft.victims.includes(member.workerId)) && <p className="text-xs">{tCommon('workerAlike')}</p>}
            {/* The team unread, or not this account's to read: the report's own stay, nobody else can be picked. */}
            {correcting && teamRead === null && (
              <p id={nobodyToPick ? 'hse-victims-nobody' : undefined} className={cn('text-xs', nobodyToPick && errorOf('victims') ? 'text-danger' : 'text-fg-muted')}>
                {t(nobodyToPick ? 'teamNobody' : 'teamOnlyNamed')}
              </p>
            )}
            {victimsError && (
              <p id="hse-victims-error" className="text-xs text-danger">
                {victimsError}
              </p>
            )}
          </fieldset>
          <Select
            label={t('severity')}
            value={draft.severity ?? ''}
            options={[{ value: '', label: t('severityChoose') }, ...SEVERITIES.map((severity) => ({ value: severity, label: severities(severity) }))]}
            onChange={(event) => set({ severity: event.target.value === '' ? null : (event.target.value as HseSeverity) })}
            error={errorOf('severity')}
          />
        </>
      )}
      <Field label={t('place')} hint={t('placeHint')} value={draft.place} dir="auto" autoComplete="off" onChange={(event) => set({ place: event.target.value })} error={errorOf('place')} />
      <TextArea label={t('immediateActions')} value={draft.immediateActions} onChange={(immediateActions) => set({ immediateActions })} error={errorOf('immediateActions')} />
      {correcting ? (
        <TextArea label={t('correctionReason')} hint={t('correctionReasonHint')} value={reason} onChange={setReason} error={errorOf('reason')} />
      ) : (
        <p className="text-xs text-fg-muted">{t('photosOnPhone')}</p>
      )}
      {unplaced.map((problem) => (
        <Alert key={`${problem.field}-${problem.key}`} tone="danger">
          {t(`errors.${problem.key}`, problemLimit(problem.key))}
        </Alert>
      ))}
      {sending.isError && fromApi.length === 0 && <Alert tone="danger">{t('failed')}</Alert>}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          {t('cancel')}
        </Button>
        <Button type="submit" variant="primary" loading={sending.isPending}>
          {t(correcting ? 'correctSend' : 'send')}
        </Button>
      </div>
    </form>
  );
}

/**
 * The moment typed in the field (`YYYY-MM-DDTHH:mm`, the site's clock),
 * written in the app's language, Latin digits and 24 h: « 10 déc. 2026, 09:30 »,
 * in Arabic too — never the browser's « 12/10/2026, 09:30 AM ». Nothing while
 * the field is empty or half typed.
 */
export function momentSaid(value: string, locale: Locale): string | undefined {
  const moment = instantOf(value);
  if (Number.isNaN(moment.getTime())) {
    return undefined;
  }
  return new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23', timeZone: 'Africa/Tunis' }).format(moment);
}
