'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import {
  absenceAfter,
  attendanceCount,
  hasReason,
  Permission,
  type IAttendanceEntry,
  type IDayAbsence,
  type IRecordAttendance,
  siteToday,
} from '@chantia/shared';
import { Alert, Avatar, Button, ButtonLink, Card, ConfirmDialog, Dialog, EmptyState, Skeleton, toneFor } from '@/shared/ui';
import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon, SuccessIcon } from '@/shared/lib/icons';
import { formatDate, formatMoment } from '@/shared/lib/format';
import { cn } from '@/shared/lib/cn';
import { isolate } from '@/shared/lib/told-apart';
import { directionOf, type Locale } from '@/shared/i18n/config';
import { ApiError } from '@/shared/api/http-client';
import { usePermission } from '@/features/auth';
import {
  useAttendanceDay,
  useRecordAttendance,
  useValidateAttendanceDay,
} from '../api/team.queries';
import { describeState, nextPresence, placementOf, shiftDay, isCalendarDay } from '../model/team';
import { absencePayload, ATTENDANCE_ABSENCE_READY, autoReason, keptAbsence, onLeave, takesLeaveOff, tapPayload } from '../model/absence';
import { AbsenceChoice } from './absence-choice';
import { LikeYesterday } from './like-yesterday';

export interface TeamPageProps {
  /** The current worksite — chosen in the switcher, handed in by the route. */
  worksiteId: string;
  /** A day asked for in the address (`?date=`), from a worker's month: kept if it is one, gone by or today. */
  initialDate?: string | null;
}

/**
 * The roll call, one tap per person, on the real day of a real worksite.
 *
 * Each row is one big button: present or absent. A present worker on several
 * tasks that day gets the tasks to pick from under the row — plus « au
 * chantier », the day as a general cost; a worker on a single task has it
 * deduced. Once the foreman validates, the day is locked: the rows stop
 * answering, except for somebody allowed to correct it — and then each change
 * asks why, and stays written under the worker with who made it and when.
 */
export function TeamPage({ worksiteId, initialDate = null }: TeamPageProps) {
  const t = useTranslations('team');
  const locale = useLocale() as Locale;
  // A name in the other script keeps the screen's side (see the roll-call row).
  const screenSide = directionOf(locale) === 'rtl' ? 'text-right' : 'text-left';
  // The site's day (Africa/Tunis), as the API and a worker's month read it — not the browser's.
  const today = siteToday(new Date());
  const [date, setDate] = useState(() => (isCalendarDay(initialDate) && initialDate <= today ? initialDate : today));
  const [correcting, setCorrecting] = useState<{
    entry: IAttendanceEntry;
    payload: IRecordAttendance;
  } | null>(null);
  const [reason, setReason] = useState('');
  /** Whoever is on leave, tapped: asked before the leave goes. */
  const [leavingId, setLeavingId] = useState<string | null>(null);

  const day = useAttendanceDay(worksiteId, date);
  const record = useRecordAttendance(worksiteId, date);
  const validate = useValidateAttendanceDay(worksiteId, date);
  // On this worksite: a right on another one validates or corrects nothing here.
  const mayValidate = usePermission(Permission.TIMESHEET_MANAGE, worksiteId);
  const mayCorrect = usePermission(Permission.TIMESHEET_CORRECT, worksiteId);
  // « Comme hier » writes: offered, and its days read, only to who records here.
  const mayRecord = usePermission(Permission.TIMESHEET_RECORD, worksiteId);
  // Who puts people on this worksite: sent to where that is done, the home page's « Tâches ».
  const mayStaff = usePermission(Permission.WORKSITE_MANAGE, worksiteId);

  const entries = day.data?.entries ?? [];
  const locked = Boolean(day.data?.validatedAt);
  const editable = !locked || mayCorrect;
  const { present, total } = attendanceCount(entries);
  // As last read: the leave taken off meanwhile, or the day validated, there is nothing left to ask — nor later by itself.
  const leaving = locked ? undefined : entries.find((entry) => entry.workerId === leavingId && takesLeaveOff(entry, true));
  if (leavingId !== null && !leaving) {
    setLeavingId(null);
  }
  const failure = record.error ?? validate.error;

  // On a validated day, a change waits here for its reason.
  const tap = (entry: IAttendanceEntry, taskId?: string | null) => {
    // On a validated day, the correction says it.
    if (!locked && takesLeaveOff(entry, nextPresence(entry))) {
      record.reset();
      setLeavingId(entry.workerId);
      return;
    }
    send(entry, taskId === undefined ? tapPayload(entry, nextPresence(entry)) : tapPayload(entry, true, taskId));
  };
  const send = (entry: IAttendanceEntry, payload: IRecordAttendance) => {
    if (locked) {
      setCorrecting({ entry, payload });
      setReason('');
      return;
    }
    record.mutate({ workerId: entry.workerId, payload });
  };

  const confirmCorrection = (event: FormEvent) => {
    event.preventDefault();
    if (!correcting || !hasReason(reason)) {
      return;
    }
    record.mutate(
      { workerId: correcting.entry.workerId, payload: { ...correcting.payload, reason: reason.trim() } },
      { onSuccess: () => setCorrecting(null) },
    );
  };

  const words = {
    absent: t('absent'),
    onWorksite: t('onWorksite'),
    removedTask: t('removedTask'),
    absence: ({ kind, part }: IDayAbsence) => `${t(`absence.kind.${kind}`)} · ${t(`absence.part.${part}`)}`,
  };
  // The way it is read: not mirrored by itself in a right-to-left sentence.
  const becomes = directionOf(locale) === 'rtl' ? '←' : '→';
  const reasonOf = (reason: string) => {
    const auto = autoReason(reason);
    return auto ? t(auto) : `« ${reason} »`;
  };
  const timeOf = (iso: string) => formatMoment(iso, locale);

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-3">
      <Card className="flex flex-col gap-4 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-xl font-semibold tracking-tight">{t('title')}</h1>
            <div className="mt-1 flex items-center gap-1">
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('previousDay')}
                onClick={() => setDate(shiftDay(date, -1))}
              >
                <ChevronLeftIcon className="size-4 rtl:rotate-180" aria-hidden />
              </Button>
              <span className="text-sm font-medium">
                {date === today ? t('today') : formatDate(date, locale)}
              </span>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('nextDay')}
                disabled={date >= today}
                onClick={() => setDate(shiftDay(date, 1))}
              >
                <ChevronRightIcon className="size-4 rtl:rotate-180" aria-hidden />
              </Button>
            </div>
          </div>
          <p className="text-end" aria-live="polite">
            <span className="block text-2xl font-semibold text-success tabular-nums">
              {present} / {total}
            </span>
            <span className="text-xs text-fg-muted">{t('present')}</span>
          </p>
        </div>

        {locked && (
          <Alert tone="info">
            {mayCorrect ? t('lockedCorrectable') : t('locked')}
          </Alert>
        )}

        {day.isPending ? (
          <Skeleton className="h-64 rounded-xl" />
        ) : day.isError ? (
          <Alert tone="danger">{t('loadError')}</Alert>
        ) : entries.length === 0 ? (
          <EmptyState
            title={t('emptyTitle')}
            description={t(mayStaff ? 'emptyDescription' : 'emptyDescriptionAsk')}
            action={mayStaff ? <ButtonLink href="/#tasks">{t('emptyAction')}</ButtonLink> : undefined}
          />
        ) : (
          <>
            {!locked && mayRecord && day.data && <LikeYesterday worksiteId={worksiteId} today={day.data} />}
            {editable && <p className="text-sm text-fg-muted">{t('hint')}</p>}
            <ul className="flex flex-col gap-2">
              {entries.map((entry) => {
                const here = entry.present === true;
                const placement = placementOf(entry);
                // The choice under the row says it already, where it is.
                const leave = onLeave(entry) && !(ATTENDANCE_ABSENCE_READY && editable);
                return (
                  <li key={entry.workerId} className="flex flex-col gap-1.5">
                    <div className="flex items-stretch gap-1.5">
                      <button
                        type="button"
                        aria-pressed={here}
                        disabled={!editable || record.isPending}
                        onClick={() => tap(entry)}
                        className={cn(
                          // On a phone (375 px) the badge goes under the name: the name and the qualification get the row's width.
                          'flex min-w-0 flex-1 items-center gap-3 rounded-xl border-2 p-2.5 text-start transition-colors max-sm:flex-col max-sm:items-start max-sm:gap-1.5',
                          'disabled:cursor-not-allowed',
                          here
                            ? 'border-success bg-success-subtle'
                            : 'border-border bg-surface-raised enabled:hover:bg-surface-muted',
                        )}
                      >
                        {/* On a phone (375 px), the name needs the room: the initials go. */}
                        <Avatar
                          name={entry.workerName}
                          tone={toneFor(entry.workerId)}
                          size="lg"
                          decorative
                          className="max-sm:hidden"
                        />
                        <span className="flex min-w-0 flex-1 flex-col max-sm:w-full">
                          {/* `dir="auto"`: a Latin name in Arabic, or an Arabic one in French, is cut at its own end — its first name stays.
                              Aligned on the screen's side, not the name's: the column stays straight beside the avatar. Not `rtl:` —
                              it matches `:dir(rtl)` of the span itself, an Arabic name in French would go right. */}
                          <span dir="auto" className={cn('truncate font-semibold', screenSide)} title={entry.workerName}>
                            {entry.workerName}
                          </span>
                          <span dir="auto" className={cn('truncate text-sm text-fg-muted', screenSide)}>
                            {here && placement.kind === 'task'
                              ? placement.label
                              : here && placement.kind === 'worksite'
                                ? t('onWorksite')
                                : [entry.qualification, leave && t('leave.word')].filter(Boolean).join(' · ')}
                          </span>
                        </span>
                        <span
                          className={cn(
                            'inline-flex h-8 shrink-0 items-center rounded-full px-2.5 text-sm font-semibold sm:px-3',
                            here
                              ? 'bg-success text-fg-on-accent'
                              : entry.present === false
                                ? 'bg-danger-subtle text-danger-on-subtle'
                                : 'bg-surface-muted text-fg-muted',
                          )}
                        >
                          {here ? t('here') : entry.present === false ? t('absent') : t('notTapped')}
                        </span>
                      </button>
                      <Link
                        href={`/team/${entry.workerId}/month`}
                        aria-label={t('month', { name: entry.workerName })}
                        className="grid w-10 shrink-0 place-items-center rounded-xl text-fg-muted hover:bg-surface-muted hover:text-fg"
                      >
                        <CalendarIcon className="size-5" aria-hidden />
                      </Link>
                      <Link
                        href={`/team/${entry.workerId}`}
                        aria-label={t('profile', { name: entry.workerName })}
                        className="grid w-10 shrink-0 place-items-center rounded-xl text-fg-muted hover:bg-surface-muted hover:text-fg"
                      >
                        <ChevronRightIcon className="size-5 rtl:rotate-180" aria-hidden />
                      </Link>
                    </div>

                    {/* What was changed after validation: who, when, why. */}
                    {entry.corrections.length > 0 && (
                      <ul className="flex flex-col gap-1 ps-14" aria-label={t('correctionsOf', { name: entry.workerName })}>
                        {entry.corrections.map((correction) => (
                          <li key={correction.id} className="text-xs text-fg-muted">
                            <span className="font-medium text-signal-on-subtle">
                              {t('correctedBy', { when: timeOf(correction.correctedAt), who: correction.correctedBy })}
                            </span>{' '}
                            {describeState(correction.before, entry.tasks, words)} {becomes}{' '}
                            {describeState(correction.after, entry.tasks, words)} — {reasonOf(correction.reason)}
                          </li>
                        ))}
                      </ul>
                    )}

                    {/* Why absent, a whole day or half — or half a day of leave while present (docs/21, step B). */}
                    {ATTENDANCE_ABSENCE_READY && editable && (
                      <AbsenceChoice
                        entry={entry}
                        disabled={record.isPending}
                        onChoose={(absence) => {
                          const payload = absencePayload(entry, absence);
                          if (payload !== null) {
                            send(entry, payload);
                          }
                        }}
                      />
                    )}

                    {/* Several tasks that day: which one the day is costed on. */}
                    {here && entry.tasks.length > 1 && (
                      <div
                        role="group"
                        aria-label={t('taskFor', { name: entry.workerName })}
                        className="flex flex-wrap gap-1.5 ps-14"
                      >
                        {[...entry.tasks, null].map((task) => {
                          const on = (task?.id ?? null) === entry.taskId;
                          return (
                            <button
                              key={task?.id ?? 'worksite'}
                              type="button"
                              aria-pressed={on}
                              disabled={!editable || record.isPending}
                              onClick={() => tap(entry, task?.id ?? null)}
                              className={cn(
                                'h-8 rounded-full px-3 text-xs font-semibold transition-colors',
                                on
                                  ? 'bg-primary text-fg-on-accent'
                                  : 'bg-surface-muted text-fg-muted enabled:hover:text-fg',
                              )}
                            >
                              {task?.label ?? t('onWorksite')}
                            </button>
                          );
                        })}
                        {placement.kind === 'pick' && (
                          <span className="self-center text-xs font-medium text-signal-on-subtle">
                            {t('pickTask')}
                          </span>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        )}

        {failure && (
          <Alert tone="danger">
            {failure instanceof ApiError && failure.status === 403
              ? t('locked')
              : failure instanceof ApiError && failure.status === 409 && (failure.fields ?? []).some((field) => field.code === 'form.errors.stale')
                ? t('absence.stale')
                : t('saveError')}
          </Alert>
        )}

        {locked ? (
          <p className="flex items-center gap-2 text-sm font-medium text-success-on-subtle">
            <SuccessIcon className="size-4 shrink-0" aria-hidden />
            {t('validated', { count: present })}
          </p>
        ) : (
          mayValidate &&
          entries.length > 0 && (
            <Button
              variant="primary"
              className="h-12 text-base"
              disabled={validate.isPending}
              onClick={() => validate.mutate()}
            >
              {t('validate')}
            </Button>
          )
        )}
      </Card>

      <ConfirmDialog
        open={leaving !== undefined}
        tone="danger"
        title={t('leave.ask')}
        description={
          <>
            <span className="block">{isolate(leaving?.workerName ?? '')}</span>
            {/* The reasons offered, it can be set again from the row. */}
            {!ATTENDANCE_ABSENCE_READY && <span className="block">{t('leave.notGivenBack')}</span>}
          </>
        }
        confirmLabel={t('leave.remove')}
        cancelLabel={t('leave.keep')}
        onCancel={() => setLeavingId(null)}
        onConfirm={() => {
          if (leaving) {
            send(leaving, tapPayload(leaving, true));
          }
          setLeavingId(null);
        }}
      />

      <Dialog
        open={correcting !== null}
        title={correcting ? t('correctTitle', { name: correcting.entry.workerName }) : ''}
        closeLabel={t('cancel')}
        onClose={() => setCorrecting(null)}
        busy={record.isPending}
        footer={
          <div className="flex justify-end gap-2">
            <Button onClick={() => setCorrecting(null)} disabled={record.isPending}>
              {t('cancel')}
            </Button>
            <Button
              variant="primary"
              type="submit"
              form="correction-form"
              disabled={!hasReason(reason) || record.isPending}
            >
              {t('correct')}
            </Button>
          </div>
        }
      >
        {correcting && (
          <form id="correction-form" onSubmit={confirmCorrection} className="flex flex-col gap-3">
            <p className="text-sm">
              {describeState(
                {
                  present: correcting.entry.present === true,
                  taskId: correcting.entry.taskId,
                  absence: keptAbsence(correcting.entry),
                },
                correcting.entry.tasks,
                words,
              )}{' '}
              {becomes}{' '}
              <span className="font-semibold">
                {describeState(
                  {
                    present: correcting.payload.present,
                    taskId:
                      correcting.payload.taskId === undefined
                        ? correcting.entry.taskId
                        : correcting.payload.taskId,
                    // Named by the correction: said below. Left out: what the day keeps.
                    absence: correcting.payload.absence === undefined ? absenceAfter(keptAbsence(correcting.entry), correcting.payload).absence : null,
                  },
                  correcting.entry.tasks,
                  words,
                )}
                {/* The absence the correction sets, said with it. */}
                {correcting.payload.absence !== undefined &&
                  ` · ${
                    correcting.payload.absence === null
                      ? t(correcting.payload.present ? 'absence.none' : 'absence.toQualify')
                      : words.absence(correcting.payload.absence)
                  }`}
              </span>
            </p>
            {takesLeaveOff(correcting.entry, correcting.payload.present) && (
              <p className="text-sm font-medium text-signal-on-subtle">{t('leave.corrected')}</p>
            )}
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              {t('reason')}
              <textarea
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                rows={3}
                maxLength={200}
                placeholder={t('reasonPlaceholder')}
                className="rounded-control border border-border-strong bg-surface-raised px-3 py-2 font-normal"
              />
            </label>
            <p className="text-xs text-fg-muted">{t('reasonHint')}</p>
          </form>
        )}
      </Dialog>
    </div>
  );
}
