'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useQueryClient } from '@tanstack/react-query';
import {
  JOURNAL_ENTRY_KIND_LABELS,
  JOURNAL_PHOTOS_MAX,
  JOURNAL_TEXT_MAX,
  JournalEntryKind,
  saysSomething,
  type IJournalEntry,
  type TaskOption,
} from '@chantia/shared';
import { Alert, AnswerAlert, Button, Card, CardBody } from '@/shared/ui';
import { useSession } from '@/features/auth';
import type { Locale } from '@/shared/i18n/config';
import { recordJournalEntry, uploadJournalPhoto } from '../api/journal-entry.api';
import { journalKeys } from '../api/journal.queries';
import { noteError, RESTART_AFTER } from '../model/note-entry';

/**
 * One try at taking a note: its key, its time, and each photo's file once
 * sent. Fixed at the first send — sent again after an answer lost, the same
 * note under the same key, its photos not sent twice.
 */
interface Attempt {
  clientId: string;
  notedAt: string;
  fileIds: (string | null)[];
}

/**
 * Taking a note on a day's page, on the API: what was done, an incident, a
 * visit, a free note — with its photos. From the first send, what was sent is
 * held: the API gives back the note taken under that key, never a second one.
 * A closed day takes it all the same, marked late.
 */
export function JournalNoteForm({
  worksiteId,
  date,
  closed,
  tasks = [],
  corrects = null,
  onCancelCorrection,
}: {
  worksiteId: string;
  date: string;
  closed: boolean;
  /** The worksite's tasks to take the note on; none chosen, the note is the day's. */
  tasks?: readonly TaskOption[];
  /** The note this one corrects: received already, so it has its id (docs/19 — online only). */
  corrects?: IJournalEntry | null;
  onCancelCorrection?: () => void;
}) {
  const t = useTranslations('journalNote');
  const locale = useLocale() as Locale;
  const queryClient = useQueryClient();
  const { sessionSignal } = useSession();
  const [kind, setKind] = useState<JournalEntryKind | ''>('');
  const [text, setText] = useState('');
  const [taskId, setTaskId] = useState('');
  const [photos, setPhotos] = useState<File[]>([]);
  // Changed to empty the file field: a file input cannot be cleared through its value.
  const [fileField, setFileField] = useState(0);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [taken, setTaken] = useState<IJournalEntry | null>(null);
  // Two submits in one frame: the state is not there yet, this is.
  const sending = useRef(false);
  const held = attempt !== null;
  const gone = attempt?.fileIds.filter((id) => id !== null).length ?? 0;

  /** `withSent`: no room for the photos left, only those already gone are kept — the same content from then on. */
  const send = async (withSent = false) => {
    if (sending.current) {
      return;
    }
    setFailure(null);
    if (!kind) {
      setFailure('kind');
      return;
    }
    if (!saysSomething(text) || text.length > JOURNAL_TEXT_MAX) {
      setFailure('text');
      return;
    }
    if (photos.length > JOURNAL_PHOTOS_MAX) {
      setFailure('tooManyPhotos');
      return;
    }
    const current: Attempt = attempt ?? { clientId: crypto.randomUUID(), notedAt: new Date().toISOString(), fileIds: photos.map(() => null) };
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
          fileIds[index] = await uploadJournalPhoto(worksiteId, photo, signal);
          setAttempt({ ...current, fileIds: [...fileIds] });
        }
      }
      if (signal.aborted) {
        // The session ended while a photo went: no note under the next one.
        return;
      }
      const entry = await recordJournalEntry(
        worksiteId,
        date,
        {
          clientId: current.clientId,
          kind,
          text,
          taskId: taskId || null,
          photoFileIds: fileIds.filter((id): id is string => id !== null),
          correctsEntryId: corrects?.id ?? null,
          notedAt: current.notedAt,
        },
        signal,
      );
      setTaken(entry);
      await queryClient.invalidateQueries({ queryKey: journalKeys.ofWorksite(worksiteId) });
    } catch (error) {
      if (signal.aborted) {
        return;
      }
      const key = noteError(error);
      if (key === 'photos') {
        // The API no longer has a photo, or holds it as another note's: each goes again, under the same key.
        setAttempt({ ...current, fileIds: kept.map(() => null) });
      }
      setFailure(key);
    } finally {
      sending.current = false;
      setPending(false);
    }
  };

  /** After a refusal that says nothing was taken: the same note, under a new key, open to change. */
  const restart = () => {
    setAttempt(null);
    setFailure(null);
  };

  const another = () => {
    setKind('');
    setText('');
    setTaskId('');
    setPhotos([]);
    setFileField((field) => field + 1);
    setAttempt(null);
    setFailure(null);
    setTaken(null);
  };

  if (taken) {
    return (
      <Card>
        <CardBody className="flex flex-col gap-3">
          <Alert tone="success">{t(taken.late ? 'takenLate' : 'taken')}</Alert>
          {taken.clockAdjusted && <p className="text-sm text-fg-muted">{t('clockAdjusted')}</p>}
          {taken.taskDropped && <p className="text-sm text-fg-muted">{t('taskDropped')}</p>}
          <div>
            <Button variant="primary" onClick={another}>
              {t('another')}
            </Button>
          </div>
        </CardBody>
      </Card>
    );
  }

  return (
    <Card>
      <CardBody>
        <form method="post" onSubmit={(event: FormEvent) => {
            event.preventDefault();
            void send();
          }} className="flex flex-col gap-4">
          <h4 className="font-semibold">{t(corrects ? 'correctTitle' : 'title')}</h4>
          {corrects && (
            <div className="flex flex-wrap items-center gap-2 text-sm text-fg-muted">
              <span>{t('correcting', { name: corrects.authorLabel })}</span>
              <q className="italic">{corrects.text.slice(0, 120)}</q>
              {!held && onCancelCorrection && (
                <Button variant="secondary" onClick={onCancelCorrection}>
                  {t('cancelCorrection')}
                </Button>
              )}
            </div>
          )}
          {closed && <Alert tone="info">{t('closedDay')}</Alert>}
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            {t('kind')}
            <select
              value={kind}
              required
              disabled={held}
              onChange={(event) => setKind(event.target.value as JournalEntryKind)}
              className="rounded-control border border-border-strong bg-surface-raised px-3 py-2 font-normal"
            >
              <option value="" disabled>
                {t('chooseKind')}
              </option>
              {Object.values(JournalEntryKind).map((value) => (
                <option key={value} value={value}>
                  {JOURNAL_ENTRY_KIND_LABELS[value][locale]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            {t('text')}
            <textarea
              value={text}
              required
              rows={4}
              maxLength={JOURNAL_TEXT_MAX}
              disabled={held}
              onChange={(event) => setText(event.target.value)}
              className="rounded-control border border-border-strong bg-surface-raised px-3 py-2 font-normal"
            />
          </label>
          {tasks.length > 0 && (
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              {t('task')}
              <select
                value={taskId}
                disabled={held}
                onChange={(event) => setTaskId(event.target.value)}
                className="rounded-control border border-border-strong bg-surface-raised px-3 py-2 font-normal"
              >
                <option value="">{t('noTask')}</option>
                {tasks.map((task) => (
                  <option key={task.id} value={task.id}>
                    {task.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            {t('photos', { max: JOURNAL_PHOTOS_MAX })}
            <input
              key={fileField}
              type="file"
              accept="image/*"
              multiple
              disabled={held}
              onChange={(event) => {
                // Added to those chosen, never in their place; past the bound, said and left out.
                const picked = Array.from(event.target.files ?? []);
                const room = JOURNAL_PHOTOS_MAX - photos.length;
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
                  <span className="max-w-24 truncate text-xs text-fg-muted">{photo.name}</span>
                  {failure === 'storageFull' && attempt?.fileIds[index] === null && <span className="text-xs font-medium text-danger">{t('photoNotSent')}</span>}
                  {!held && (
                    <Button variant="secondary" size="sm" onClick={() => setPhotos(photos.filter((_, at) => at !== index))}>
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
              {t(`errors.${failure}`)}
            </AnswerAlert>
          )}
          {failure !== null && RESTART_AFTER.has(failure) && (
            <div>
              <Button variant="secondary" className="h-auto min-h-10 py-2" onClick={restart}>
                {t('restart')}
              </Button>
            </div>
          )}
          <Button type="submit" variant="primary" loading={pending}>
            {t(attempt ? 'retry' : 'submit')}
          </Button>
          {failure === 'storageFull' && (
            <Button variant="secondary" onClick={() => void send(true)}>
              {t('sendWithSent', { count: gone })}
            </Button>
          )}
        </form>
      </CardBody>
    </Card>
  );
}

/** A chosen photo, seen before it is sent: a link to the file in memory, let go with the thumbnail. */
function Thumb({ file, alt }: { file: File; alt: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    // Where a link cannot be made (a test runner, an old browser): no thumbnail, the name says which.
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
