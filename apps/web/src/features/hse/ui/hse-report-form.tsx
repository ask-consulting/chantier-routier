'use client';

import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { useRequestId } from '@/shared/lib/request-id';
import { HSE_LIMITS, HseEventKind, HseSeverity, type IHseEvent } from '@chantia/shared';
import { Permission } from '@chantia/shared';
import { usePermission } from '@/features/auth';
import { ApiError } from '@/shared/api/http-client';
import { cn } from '@/shared/lib/cn';
import { Alert, Button, Checkbox, Field, Select } from '@/shared/ui';
import { useCorrectHseEvent, useCreateHseEvent } from '../api/hse.queries';
import {
  correctionBody,
  correctionProblems,
  correctionTeam,
  draftOf,
  hseBody,
  hseDraftProblems,
  hseErrorKey,
  localInputValue,
  type HseDraft,
  type HseFormProblem,
  type HseTeamMember,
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
 * `team`: the workers the report may name; `null` when it could not be read —
 * an accident cannot be reported then, a near miss still can.
 *
 * `correcting`: a report read whole (`correctable`), corrected under
 * `hse:manage` — the whole report again, with why, on the clock of its
 * reporting; its own victims stay offered, even off today's roll call.
 */
export function HseReportForm({
  worksiteId,
  team: teamRead,
  onDone,
  correcting,
}: {
  worksiteId: string;
  team: readonly HseTeamMember[] | null;
  onDone: () => void;
  correcting?: IHseEvent;
}) {
  const t = useTranslations('hse.form');
  const kinds = useTranslations('hse.kind');
  const severities = useTranslations('hse.severity');
  // Kept after a cut or a 5xx — sent again, it is the same report; renewed after a refusal.
  const { requestId, afterFailure } = useRequestId();
  const team = correcting ? correctionTeam(teamRead, correcting) : teamRead;
  // Today's team comes from the roll call, read under timesheet:read only: without it, said apart from a failed read.
  const readsTeam = usePermission(Permission.TIMESHEET_READ, worksiteId);
  const [reason, setReason] = useState('');
  const [draft, setDraft] = useState<HseDraft>(() => correcting ? draftOf(correcting) : ({
    kind: HseEventKind.ACCIDENT,
    occurredAt: localInputValue(new Date()),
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
  const latest = localInputValue(correcting ? new Date(correcting.reportedAt) : new Date());
  const set = (patch: Partial<HseDraft>) => setDraft((current) => ({ ...current, ...patch }));

  const local = tried ? problemsOf(draft) : [];
  const fromApi: HseFormProblem[] =
    sending.error instanceof ApiError
      ? (sending.error.fields ?? []).map((field) => ({ field: (field.field ?? 'form') as HseFormProblem['field'], key: hseErrorKey(field.code) }))
      : [];
  const problems = local.length > 0 ? local : fromApi;
  const errorOf = (field: HseFormProblem['field']) => {
    const problem = problems.find((one) => one.field === field);
    return problem ? t(`errors.${problem.key}`, { max: HSE_LIMITS.victimsMax }) : undefined;
  };
  const accident = draft.kind === HseEventKind.ACCIDENT;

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
      <Field
        label={t('occurredAt')}
        type="datetime-local"
        value={draft.occurredAt}
        max={latest}
        onChange={(event) => set({ occurredAt: event.target.value })}
        error={errorOf('occurredAt')}
      />
      <TextArea label={t('description')} hint={t('descriptionHint')} value={draft.description} onChange={(description) => set({ description })} error={errorOf('description')} rows={4} />
      {accident && (
        <>
          <fieldset className="flex flex-col gap-2" aria-describedby={errorOf('victims') ? 'hse-victims-error' : undefined}>
            <legend className="mb-1.5 text-sm font-medium">{t('victims')}</legend>
            {team === null ? (
              <Alert tone="signal">{t(readsTeam ? 'teamUnreadable' : 'teamNotAllowed')}</Alert>
            ) : team.length === 0 ? (
              <p className="text-sm text-fg-muted">{t('teamEmpty')}</p>
            ) : (
              team.map((member) => (
                <Checkbox
                  key={member.workerId}
                  label={member.name}
                  checked={draft.victims.includes(member.workerId)}
                  onChange={(event) =>
                    set({ victims: event.target.checked ? [...draft.victims, member.workerId] : draft.victims.filter((id) => id !== member.workerId) })
                  }
                />
              ))
            )}
            {errorOf('victims') && (
              <p id="hse-victims-error" className="text-xs text-danger">
                {errorOf('victims')}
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
          {t(`errors.${problem.key}`, { max: HSE_LIMITS.victimsMax })}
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
