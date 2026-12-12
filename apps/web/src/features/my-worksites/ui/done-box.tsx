'use client';

import { useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Permission, PROGRESS_ERRORS, PROGRESS_REASON_MAX, siteToday, type IDoneChangedParams, type IWorksiteTask } from '@chantia/shared';
import { ApiError } from '@/shared/api/http-client';
import { Alert, Button, ConfirmDialog, Dialog, useToast } from '@/shared/ui';
import { formatDate } from '@/shared/lib/format';
import type { Locale } from '@/shared/i18n/config';
import { usePermission } from '@/features/auth';
import { useCompletions, useMarkDone, useReopenTask } from '../api/my-worksites.queries';
import { doneOverPlanned, type LineMode } from '../model/done';
import { siteDateTime } from '../model/my-worksites';
import { OwnMeasure } from './own-measure';

/** A name or a task in a sentence: isolated, so an Arabic one never turns the French round, nor the reverse. */
const isolate = (text: string) => `\u2068${text}\u2069`;


const codeOf = (error: unknown) => (error instanceof ApiError ? (error.fields ?? [])[0] : undefined);

/** The line's state and what can be done with it, for a lowest line whose progress is not a slider (docs/27). */
export function DoneBox({ line, worksiteId, mode, busy }: { line: IWorksiteTask; worksiteId: string; mode: Exclude<LineMode, 'slider' | 'control'>; busy: boolean }) {
  const t = useTranslations('myWorksites.done');
  const locale = useLocale() as Locale;
  const toast = useToast();
  const canMark = usePermission(Permission.PROGRESS_RECORD, worksiteId);
  const canReopen = usePermission(Permission.PROGRESS_REOPEN, worksiteId);
  const mark = useMarkDone();
  const reopen = useReopenTask();
  const [asking, setAsking] = useState<'mark' | 'reopen' | null>(null);
  const [reason, setReason] = useState('');
  const [history, setHistory] = useState(false);
  // One key per mark asked, with the event it was asked against: sent again after a failure
  // unanswered, the API takes it once. Read again meanwhile on another event, the body would
  // differ under the same key (409 `clientIdTaken`): a new key goes with it.
  const key = useRef<{ clientId: string; basedOn: string | null } | null>(null);
  const name = (label: string | null) => isolate(label ?? t('takeover'));

  /** What a refusal says, in the reader's words: never one from the API. */
  const refusal = (error: unknown) => {
    const field = codeOf(error);
    switch (field?.code) {
      case PROGRESS_ERRORS.doneChanged: {
        const params = field.params as unknown as IDoneChangedParams | undefined;
        return t(params?.kind === 'reopened' ? 'errors.doneChangedReopened' : 'errors.doneChangedDone', { name: name(params?.byLabel ?? null) });
      }
      case PROGRESS_ERRORS.notDone:
        return t('errors.notDone');
      case PROGRESS_ERRORS.measured:
        return t('errors.measured');
      case PROGRESS_ERRORS.reasonRequired:
        return t('errors.reasonRequired');
      case PROGRESS_ERRORS.reasonTooLong:
        return t('errors.reasonTooLong', { max: PROGRESS_REASON_MAX });
      case 'form.errors.worksiteCompleted':
        return t('errors.worksiteCompleted');
      default:
        return error instanceof ApiError && (error.status === 403 || error.status === 404) ? t('errors.forbidden') : t('errors.generic');
    }
  };
  /** Refused for good — someone changed it meanwhile, or it cannot be: the key goes, the line shows what is there. */
  const final = (error: unknown) => error instanceof ApiError && error.status >= 400 && error.status < 500;

  const confirmMark = () => {
    const basedOn = line.completionId ?? null;
    if (key.current?.basedOn !== basedOn) {
      key.current = { clientId: crypto.randomUUID(), basedOn };
    }
    mark.mutate(
      { taskId: line.id, clientId: key.current.clientId, basedOn },
      {
        onSuccess: () => {
          key.current = null;
          setAsking(null);
          toast(t('marked', { task: isolate(line.label) }));
        },
        onError: (error) => {
          if (final(error)) {
            key.current = null;
            setAsking(null);
          }
        },
      },
    );
  };
  const trimmed = reason.trim();
  const confirmReopen = () => {
    reopen.mutate(
      { taskId: line.id, reason: trimmed, basedOn: line.completionId ?? null },
      {
        onSuccess: () => {
          setAsking(null);
          setReason('');
          toast(t('reopened', { task: isolate(line.label) }));
        },
        onError: (error) => {
          // Changed meanwhile: what is there is shown; the reason typed stays, to send again if still wanted.
          if (codeOf(error)?.code === PROGRESS_ERRORS.doneChanged || codeOf(error)?.code === PROGRESS_ERRORS.notDone) {
            setAsking(null);
          }
        },
      },
    );
  };

  const state =
    mode === 'measured'
      ? line.measure
        ? t('measured', { figures: doneOverPlanned(line.measure) })
        : t('measuredMixed')
      : line.doneAt
        ? // No name sent: the reader is not told there is one. `null` is the takeover, said in words.
          line.doneByLabel === undefined
          ? t('doneOnUnnamed', { date: formatDate(siteToday(new Date(line.doneAt)), locale) })
          : t('doneOn', { date: formatDate(siteToday(new Date(line.doneAt)), locale), name: name(line.doneByLabel) })
        : mode === 'requalify'
          ? t('requalify', { value: line.progress })
          : t('toDo');

  return (
    <div className="flex flex-col gap-2">
      <p className={line.doneAt ? 'text-xs font-medium text-success' : 'text-xs text-fg-muted'}>{state}</p>
      {mode !== 'measured' && (
        <div className="flex flex-wrap items-center gap-2">
          {!line.doneAt && canMark && (
            <Button size="sm" variant="secondary" aria-label={t('markLabel', { task: line.label })} disabled={busy || mark.isPending} onClick={() => setAsking('mark')}>
              {t('mark')}
            </Button>
          )}
          {line.doneAt && canReopen && (
            <Button size="sm" variant="ghost" aria-label={t('reopenLabel', { task: line.label })} disabled={busy || reopen.isPending} onClick={() => setAsking('reopen')}>
              {t('reopen')}
            </Button>
          )}
          <OwnMeasure line={line} worksiteId={worksiteId} busy={busy} />
          {(line.completionId ?? null) !== null && (
            <Button size="sm" variant="ghost" aria-expanded={history} onClick={() => setHistory((open) => !open)}>
              {t('history')}
            </Button>
          )}
        </div>
      )}
      {/* Measured by its own quantity: it is changed here, where it was given. */}
      {mode === 'measured' && <OwnMeasure line={line} worksiteId={worksiteId} busy={busy} />}
      {(mark.isError || reopen.isError) && asking === null && <Alert tone="danger">{refusal(mark.error ?? reopen.error)}</Alert>}
      {history && <History taskId={line.id} name={name} />}

      <ConfirmDialog
        open={asking === 'mark'}
        title={t('confirmTitle')}
        description={
          <>
            {t('confirm', { task: isolate(line.label) })}
            {asking === 'mark' && mark.isError && <Alert tone="danger" className="mt-3">{refusal(mark.error)}</Alert>}
          </>
        }
        confirmLabel={t('confirmAction')}
        cancelLabel={t('cancel')}
        pending={mark.isPending}
        onConfirm={confirmMark}
        onCancel={() => {
          setAsking(null);
          mark.reset();
        }}
      />
      <Dialog
        open={asking === 'reopen'}
        title={t('reopenTitle', { task: isolate(line.label) })}
        onClose={() => {
          setAsking(null);
          reopen.reset();
        }}
        busy={reopen.isPending}
        closeLabel={t('cancel')}
        size="md"
        footer={
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              variant="secondary"
              onClick={() => {
                setAsking(null);
                reopen.reset();
              }}
              disabled={reopen.isPending}
            >
              {t('cancel')}
            </Button>
            <Button variant="primary" onClick={confirmReopen} disabled={reopen.isPending || trimmed.length === 0 || trimmed.length > PROGRESS_REASON_MAX}>
              {t('reopenAction')}
            </Button>
          </div>
        }
      >
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          {t('reason')}
          <textarea
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={3}
            maxLength={PROGRESS_REASON_MAX}
            className="rounded-control border border-border-strong bg-surface-raised px-3 py-2 font-normal"
          />
        </label>
        <p className="mt-1 text-xs text-fg-muted">{t('reasonHint', { max: PROGRESS_REASON_MAX })}</p>
        {asking === 'reopen' && reopen.isError && (
          <Alert tone="danger" className="mt-3">
            {refusal(reopen.error)}
          </Alert>
        )}
      </Dialog>
    </div>
  );
}

/** Each time the box was marked or reopened, the most recent first, with the reason of a reopening. */
function History({ taskId, name }: { taskId: string; name: (label: string | null) => string }) {
  const t = useTranslations('myWorksites.done');
  const locale = useLocale() as Locale;
  const events = useCompletions(taskId, true);
  if (events.isPending) {
    return <p className="text-xs text-fg-muted">…</p>;
  }
  if (events.isError) {
    return <p className="text-xs text-danger">{t('historyError')}</p>;
  }
  if (events.data.length === 0) {
    return <p className="text-xs text-fg-muted">{t('historyEmpty')}</p>;
  }
  return (
    <ol className="flex flex-col gap-1 border-s-2 border-border ps-3 text-xs">
      {events.data.map((event) => (
        <li key={event.id}>
          {event.byLabel === undefined
            ? t(event.kind === 'done' ? 'eventDoneUnnamed' : 'eventReopenedUnnamed', { date: siteDateTime(event.at, locale) })
            : t(event.kind === 'done' ? 'eventDone' : 'eventReopened', { name: name(event.byLabel), date: siteDateTime(event.at, locale) })}
          {event.reason && <span className="block text-fg-muted">{isolate(event.reason)}</span>}
        </li>
      ))}
    </ol>
  );
}
