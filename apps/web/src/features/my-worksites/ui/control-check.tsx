'use client';

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { CONTROL_COMMENT_MAX, CONTROL_PHOTOS_MAX, CONTROL_PHOTOS_MIN, CONTROL_RESULT_LABELS, ControlResult, type IControlCheck } from '@chantia/shared';
import { useSession } from '@/features/auth';
import type { Locale } from '@/shared/i18n/config';
import { Alert, AnswerAlert, Badge, Button } from '@/shared/ui';
import { recordControlCheck, uploadControlPhoto } from '../api/control-checks.api';
import { useControlChecks, useReadAgainAfterCheck } from '../api/my-worksites.queries';
import { checkError, entryProblem, FINAL, RESTART_AFTER } from '../model/control-entry';
import { siteDateTime } from '../model/my-worksites';

/** A date kept on one line: in Arabic at 375 px, « م » never goes down alone. */
export const nowrap = (chunks: ReactNode) => <span className="whitespace-nowrap">{chunks}</span>;

/**
 * One try at a check: its key, its time, and each photo's file once sent.
 * Fixed at the first send — sent again after an answer lost, the same check
 * under the same key, its photos not sent twice.
 */
interface Attempt {
  clientId: string;
  checkedAt: string;
  fileIds: (string | null)[];
}

/**
 * A control line's checks (docs/02 §3.6): its history, and — with
 * `progress:record` — a new one, accepted or refused, with its photos. A check
 * is never changed: a new one is added, the latest holds.
 */
export function ControlCheckPanel({ worksiteId, taskId, label, canRecord }: { worksiteId: string; taskId: string; label: string; canRecord: boolean }) {
  const t = useTranslations('controlCheck');
  const [open, setOpen] = useState<'form' | 'history' | null>(null);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {canRecord && (
          <Button size="sm" variant={open === 'form' ? 'primary' : 'secondary'} aria-expanded={open === 'form'} aria-label={t('recordFor', { label })} onClick={() => setOpen(open === 'form' ? null : 'form')}>
            {t('record')}
          </Button>
        )}
        <Button size="sm" variant="ghost" aria-expanded={open === 'history'} aria-label={t('historyFor', { label })} onClick={() => setOpen(open === 'history' ? null : 'history')}>
          {t('history')}
        </Button>
      </div>
      {open === 'form' && <CheckForm worksiteId={worksiteId} taskId={taskId} onDone={() => setOpen('history')} />}
      {open === 'history' && <CheckHistory taskId={taskId} />}
    </div>
  );
}

function CheckForm({ worksiteId, taskId, onDone }: { worksiteId: string; taskId: string; onDone: () => void }) {
  const t = useTranslations('controlCheck');
  const locale = useLocale() as Locale;
  const { sessionSignal } = useSession();
  const readAgain = useReadAgainAfterCheck();
  const [result, setResult] = useState<ControlResult | ''>('');
  const [comment, setComment] = useState('');
  const [photos, setPhotos] = useState<File[]>([]);
  // Changed to empty the file field: a file input cannot be cleared through its value.
  const [fileField, setFileField] = useState(0);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  // Two submits in one frame: the state is not there yet, this is.
  const sending = useRef(false);
  const held = attempt !== null;
  const gone = attempt?.fileIds.filter((id) => id !== null).length ?? 0;

  /** `withSent`: no room for the photos left, only those already gone are kept — the same content from then on. */
  const send = async (withSent = false) => {
    if (sending.current) {
      return;
    }
    const problem = entryProblem(result, comment, photos.length);
    if (problem || !result) {
      setFailure(problem);
      return;
    }
    setFailure(null);
    const current: Attempt = attempt ?? { clientId: crypto.randomUUID(), checkedAt: new Date().toISOString(), fileIds: photos.map(() => null) };
    // One after the other, stopped at the first refused: those gone are the first ones, their place unchanged.
    const kept = withSent ? photos.filter((_, index) => current.fileIds[index] !== null) : photos;
    setPhotos(kept);
    setAttempt(current);
    sending.current = true;
    setPending(true);
    // This session's: a switch or a sign-out stops what it started here.
    const signal = sessionSignal();
    const fileIds = [...current.fileIds];
    try {
      for (const [index, photo] of kept.entries()) {
        if (fileIds[index] === null) {
          // Each photo once: kept at once, a retry does not send it again.
          fileIds[index] = await uploadControlPhoto(worksiteId, photo, signal);
          setAttempt({ ...current, fileIds: [...fileIds] });
        }
      }
      if (signal.aborted) {
        return;
      }
      await recordControlCheck(
        taskId,
        {
          clientId: current.clientId,
          result,
          comment: comment.trim() ? comment : null,
          photoFileIds: fileIds.filter((id): id is string => id !== null),
          checkedAt: current.checkedAt,
        },
        signal,
      );
      await readAgain(taskId);
      onDone();
    } catch (error) {
      if (signal.aborted) {
        return;
      }
      const key = checkError(error);
      if (key === 'photos') {
        // The API no longer has a photo, or holds it as another check's: each goes again, under the same key.
        setAttempt({ ...current, fileIds: kept.map(() => null) });
      }
      setFailure(key);
      void readAgain(taskId);
    } finally {
      sending.current = false;
      setPending(false);
    }
  };

  return (
    <form method="post" onSubmit={(event: FormEvent) => {
        event.preventDefault();
        void send();
      }} className="flex flex-col gap-3 rounded-control border border-border p-3">
      <fieldset className="flex flex-wrap gap-4 text-sm" disabled={held}>
        <legend className="mb-1 font-medium">{t('result')}</legend>
        {[ControlResult.ACCEPTED, ControlResult.REFUSED].map((value) => (
          <label key={value} className="flex items-center gap-2">
            <input type="radio" name={`result-${taskId}`} value={value} checked={result === value} onChange={() => setResult(value)} />
            {CONTROL_RESULT_LABELS[value][locale]}
          </label>
        ))}
      </fieldset>
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        {t(result === ControlResult.REFUSED ? 'commentRequired' : 'comment')}
        <textarea
          dir="auto"
          value={comment}
          rows={3}
          maxLength={CONTROL_COMMENT_MAX}
          disabled={held}
          onChange={(event) => setComment(event.target.value)}
          className="rounded-control border border-border-strong bg-surface-raised px-3 py-2 font-normal"
        />
      </label>
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        {t('photos', { max: CONTROL_PHOTOS_MAX })}
        <input
          key={fileField}
          type="file"
          accept="image/*"
          multiple
          disabled={held}
          onChange={(event) => {
            // Added to those chosen, never in their place; past the bound, said and left out.
            const picked = Array.from(event.target.files ?? []);
            const room = CONTROL_PHOTOS_MAX - photos.length;
            setPhotos([...photos, ...picked.slice(0, Math.max(room, 0))]);
            setFailure(picked.length > room ? 'tooManyPhotos' : null);
            setFileField((field) => field + 1);
          }}
          className="text-sm font-normal"
        />
      </label>
      {photos.length > 0 && (
        <ul className="flex flex-wrap gap-3">
          {photos.map((photo, index) => (
            <li key={`${photo.name}-${index}`} className="flex flex-col items-start gap-1">
              <Thumb file={photo} alt={t('chosenPhoto', { index: index + 1 })} />
              {/* Which one is missing, before the check is recorded without it. */}
              {failure === 'storageFull' && attempt?.fileIds[index] === null && <span className="text-xs font-medium text-danger">{t('photoNotSent')}</span>}
              {!held && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setPhotos(photos.filter((_, at) => at !== index));
                    // Back under the bound: what was said of it no longer holds.
                    setFailure((said) => (said === 'tooManyPhotos' ? null : said));
                  }}
                >
                  {t('removePhoto', { index: index + 1 })}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {/* By the buttons: on a phone, the top of the form is off the screen. */}
      {failure && (
            <AnswerAlert tone="danger" answer={failure}>
              {t(`errors.${failure}`, { max: CONTROL_PHOTOS_MAX, comment: CONTROL_COMMENT_MAX })}
            </AnswerAlert>
          )}
      {failure !== null && RESTART_AFTER.has(failure) && (
        <div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setAttempt(null);
              setFailure(null);
            }}
          >
            {t('restart')}
          </Button>
        </div>
      )}
      {(failure === null || !FINAL.has(failure)) && (
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" loading={pending}>
            {t(attempt ? 'retry' : 'submit')}
          </Button>
          {/* A check needs its proof: with no photo gone, only room made lets it through. */}
          {failure === 'storageFull' && gone >= CONTROL_PHOTOS_MIN && (
            <Button variant="secondary" onClick={() => void send(true)}>
              {t('sendWithSent', { count: gone })}
            </Button>
          )}
        </div>
      )}
    </form>
  );
}

function CheckHistory({ taskId }: { taskId: string }) {
  const t = useTranslations('controlCheck');
  const locale = useLocale() as Locale;
  const checks = useControlChecks(taskId, true);
  // A link expired: read once more for fresh ones — never in a loop when a photo fails for another reason.
  const refreshed = useRef(false);
  const onPhotoError = () => {
    if (!refreshed.current) {
      refreshed.current = true;
      void checks.refetch();
    }
  };
  if (checks.isPending) {
    return <p className="text-sm text-fg-muted">{t('loading')}</p>;
  }
  if (checks.isError) {
    return <Alert tone="danger">{t('loadError')}</Alert>;
  }
  if (checks.data.length === 0) {
    return <p className="text-sm text-fg-muted">{t('none')}</p>;
  }
  return (
    <ol className="flex flex-col gap-3" aria-label={t('history')}>
      {checks.data.map((check: IControlCheck, at) => (
        <li key={check.id} className="flex flex-col gap-1 border-t border-border pt-2 text-sm">
          <p>
            <Badge tone={check.result === ControlResult.ACCEPTED ? 'success' : 'danger'}>{CONTROL_RESULT_LABELS[check.result][locale]}</Badge>{' '}
            {t.rich('by', { name: check.checkedByLabel, date: siteDateTime(check.checkedAt, locale), when: nowrap })}
            {at === 0 && <span className="ms-2 text-xs text-fg-muted">{t('latest')}</span>}
          </p>
          {check.comment && <p className="whitespace-pre-line" dir="auto">{check.comment}</p>}
          {check.clockAdjusted && <p className="text-xs text-fg-muted">{t('clockAdjusted')}</p>}
          {check.photos.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {check.photos.map((photo, index) => (
                <a key={photo.fileId} href={photo.url} target="_blank" rel="noopener noreferrer">
                  {/* eslint-disable-next-line @next/next/no-img-element -- a short-lived signed link, not an asset Next can optimise */}
                  <img src={photo.url} alt={t('photo', { index: index + 1 })} onError={onPhotoError} className="size-24 rounded-control object-cover" />
                </a>
              ))}
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}

/** A chosen photo, seen before it is sent: a link to the file in memory, let go with the thumbnail. */
function Thumb({ file, alt }: { file: File; alt: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let made: string;
    try {
      made = URL.createObjectURL(file);
    } catch {
      return;
    }
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [file]);
  return url ? (
    // eslint-disable-next-line @next/next/no-img-element -- a file in memory, not an asset Next can optimise
    <img src={url} alt={alt} className="size-24 rounded-control object-cover" />
  ) : (
    <span role="img" aria-label={alt} className="size-24 rounded-control bg-surface-muted" />
  );
}
