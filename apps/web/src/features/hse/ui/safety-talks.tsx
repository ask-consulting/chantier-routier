'use client';

import { useState, type FormEvent } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { HSE_LIMITS, Permission, SAFETY_TALK_TOPICS, type ISafetyTalk } from '@chantia/shared';
import { usePermission } from '@/features/auth';
import { ApiError } from '@/shared/api/http-client';
import { formatDate } from '@/shared/lib/format';
import { useRequestId } from '@/shared/lib/request-id';
import { toldApart } from '@/shared/lib/told-apart';
import type { Locale } from '@/shared/i18n/config';
import { Alert, Button, Card, CardBody, Checkbox, EmptyState, Field, Select, Skeleton } from '@/shared/ui';
import { useCreateSafetyTalk, useSafetyTalks } from '../api/hse.queries';
import { isolate } from '../model/hse-form';
import { emptyTalk, talkBody, talkDays, talkErrorKey, talkProblems, ticked, topicShown, type TalkDraft, type TalkProblem, type TalkTeamMember } from '../model/talk-form';
import { TextArea } from './hse-report-form';

/**
 * The worksite's safety talks (docs/36 §3), behind `HSE_READY`: read under
 * `hse:read` — all of them — or under `hse:report` alone — one's own; held
 * under `hse:report`. The participants come from the chosen day's roll call:
 * those present ticked, the others offered — nothing is written to the roll
 * call. Their names are read under `timesheet:read` or `hse:read` only; the
 * count, always.
 *
 * `day` / `onDay`: the day the form holds the talk on — its team read by the
 * page for that day (`team`); `null` when it could not be read.
 */
export function SafetyTalks({
  worksiteId,
  day,
  onDay,
  team,
  onHolding,
}: {
  worksiteId: string;
  day: string;
  onDay: (day: string) => void;
  team: readonly TalkTeamMember[] | null | undefined;
  /** The form opened or closed: the page reads the day's roll call only while it is open. */
  onHolding?: (open: boolean) => void;
}) {
  const t = useTranslations('hse.talk');
  const reports = usePermission(Permission.HSE_REPORT, worksiteId);
  const reads = usePermission(Permission.HSE_READ, worksiteId);
  const talks = useSafetyTalks(worksiteId, { reports, reads });
  const [holding, setHoldingState] = useState(false);
  const setHolding = (open: boolean) => {
    setHoldingState(open);
    onHolding?.(open);
  };
  const [replayed, setReplayed] = useState(false);

  if (!reports && !reads) {
    return null;
  }
  const items = talks.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <section className="flex flex-col gap-3" aria-labelledby="safety-talks-title">
      <h2 id="safety-talks-title" className="text-base font-semibold">
        {t('title')}
      </h2>
      {!reads && <p className="text-sm text-fg-muted">{t('ownOnly')}</p>}
      {replayed && <Alert tone="info">{t('replayed')}</Alert>}
      {reports &&
        (holding ? (
          <Card>
            <CardBody>
              <SafetyTalkForm
                worksiteId={worksiteId}
                day={day}
                onDay={onDay}
                team={team}
                onDone={(again) => {
                  setHolding(false);
                  setReplayed(again === true);
                }}
              />
            </CardBody>
          </Card>
        ) : (
          <div>
            <Button
              variant="secondary"
              onClick={() => {
                setReplayed(false);
                setHolding(true);
              }}
            >
              {t('hold')}
            </Button>
          </div>
        ))}
      {talks.isPending ? (
        <Skeleton className="h-20" />
      ) : talks.isError ? (
        <Alert tone="danger">{t(talks.error instanceof ApiError && talks.error.status === 403 ? 'forbidden' : 'loadError')}</Alert>
      ) : items.length === 0 ? (
        <EmptyState title={t('empty')} />
      ) : (
        <>
          <ul className="flex flex-col gap-2">
            {items.map((talk) => (
              <li key={talk.id}>
                <TalkRow talk={talk} />
              </li>
            ))}
          </ul>
          {talks.hasNextPage && (
            <div>
              <Button variant="secondary" loading={talks.isFetchingNextPage} onClick={() => void talks.fetchNextPage()}>
                {t('more')}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function TalkRow({ talk }: { talk: ISafetyTalk }) {
  const t = useTranslations('hse');
  const locale = useLocale() as Locale;
  const topic = topicShown(talk.topic);
  return (
    <Card>
      <CardBody className="flex flex-col gap-1 text-sm">
        <p className="font-medium">
          {formatDate(talk.date, locale)}
          {/* A code this screen does not know yet: the topic left out, never shown raw. */}
          {topic.kind === 'code' && <> · {t(`talk.topics.${topic.code}`)}</>}
          {topic.kind === 'text' && (
            <>
              {' · '}
              <bdi>{topic.text}</bdi>
            </>
          )}
        </p>
        {topic.kind === 'anonymised' && <p className="text-fg-muted">{t('anonymised')}</p>}
        {talk.participants === null ? (
          <p className="text-fg-muted">{t('talk.participants', { count: talk.participantCount })}</p>
        ) : (
          <p>
            {t('talk.participants', { count: talk.participantCount })}
            {talk.participants.length > 0 && <> : {talk.participants.map((one) => isolate(one.name)).join(t('victimSeparator'))}</>}
          </p>
        )}
        {talk.notes !== null && <bdi className="whitespace-pre-line">{talk.notes}</bdi>}
        <p className="text-xs text-fg-muted">
          {talk.ledByLabel === null
            ? t('talk.ledNoAuthor', { date: formatDate(talk.createdAt, locale) })
            : t('talk.ledBy', { name: isolate(talk.ledByLabel), date: formatDate(talk.createdAt, locale) })}
        </p>
      </CardBody>
    </Card>
  );
}

const PLACED: readonly TalkProblem['field'][] = ['date', 'topic', 'participants', 'notes'];

/**
 * Hold a talk: the day, the topic — a code of shared's list or a text of
 * one's own — who was there, and notes. `requestId` kept after a send left
 * without an answer (`useRequestId`): sent again, it is the same talk.
 * `onDone(replayed)`: `true` when the API gave back a talk it already had.
 */
export function SafetyTalkForm({
  worksiteId,
  day,
  onDay,
  team,
  onDone,
}: {
  worksiteId: string;
  day: string;
  onDay: (day: string) => void;
  /** `undefined`: still being read; `null`: could not be read. */
  team: readonly TalkTeamMember[] | null | undefined;
  onDone: (replayed?: boolean) => void;
}) {
  const tCommon = useTranslations('common');
  const t = useTranslations('hse.talk');
  const locale = useLocale() as Locale;
  const { requestId, afterFailure } = useRequestId();
  const [draft, setDraft] = useState<TalkDraft>(() => emptyTalk(day));
  const [tried, setTried] = useState(false);
  const create = useCreateSafetyTalk(worksiteId);
  // Who was there comes from the roll call, read under timesheet:read only: without it, said — nobody guessed.
  const readsTeam = usePermission(Permission.TIMESHEET_READ, worksiteId);
  const members = readsTeam ? (team ?? []) : [];
  const set = (patch: Partial<TalkDraft>) => setDraft((current) => ({ ...current, ...patch }));

  const local = tried ? talkProblems({ ...draft, date: day }, members, new Date()) : [];
  const fromApi: TalkProblem[] =
    create.error instanceof ApiError
      ? (create.error.fields ?? []).map((field) => ({ field: (field.field ?? 'form') as TalkProblem['field'], key: talkErrorKey(field.code) }))
      : [];
  const problems = local.length > 0 ? local : fromApi;
  const say = (problem: TalkProblem) =>
    t(`errors.${problem.key}`, { max: problem.key === 'talkParticipants' ? HSE_LIMITS.talkParticipantsMax : HSE_LIMITS.talkDaysMax });
  const errorOf = (field: TalkProblem['field']) => {
    const problem = problems.find((one) => one.field === field);
    return problem ? say(problem) : undefined;
  };
  const forbidden = create.error instanceof ApiError && create.error.status === 403;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    create.reset();
    const current = { ...draft, date: day };
    // The team unreadable leaves nobody to tick: refused here by the participants' rule, as the API would.
    if (talkProblems(current, members, new Date()).length > 0) {
      return;
    }
    create.mutate(talkBody(current, members, requestId), { onSuccess: (answer) => onDone(answer.replayed === true), onError: afterFailure });
  };

  return (
    <form method="post" onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <Select
        label={t('day')}
        value={day}
        options={talkDays(new Date()).map((one) => ({ value: one, label: formatDate(one, locale) }))}
        // Another day: another roll call — the ticks start again from it.
        onChange={(event) => {
          onDay(event.target.value);
          set({ changed: {} });
        }}
        error={errorOf('date')}
      />
      <Select
        label={t('topic')}
        value={draft.topic ?? ''}
        options={[
          { value: '', label: '—' },
          ...SAFETY_TALK_TOPICS.map((code) => ({ value: code, label: t(`topics.${code}`) })),
          { value: 'other', label: t('otherTopic') },
        ]}
        onChange={(event) => set({ topic: event.target.value === '' ? null : (event.target.value as TalkDraft['topic']) })}
        error={draft.topic === 'other' ? undefined : errorOf('topic')}
      />
      {draft.topic === 'other' && (
        <Field
          label={t('ownTopic')}
          value={draft.ownTopic}
          dir="auto"
          autoComplete="off"
          maxLength={HSE_LIMITS.talkTopicTextMax}
          onChange={(event) => set({ ownTopic: event.target.value })}
          error={errorOf('topic')}
        />
      )}
      <fieldset className="flex flex-col gap-2" aria-describedby="safety-talk-who-hint">
        <legend className="mb-1.5 text-sm font-medium">{t('who')}</legend>
        <p id="safety-talk-who-hint" className="text-xs text-fg-muted">
          {t('whoHint')}
        </p>
        {!readsTeam ? (
          <Alert tone="signal">{t('teamNotAllowed')}</Alert>
        ) : team === undefined ? (
          <Skeleton className="h-10" />
        ) : team === null ? (
          <Alert tone="signal">{t('teamUnreadable')}</Alert>
        ) : team.length === 0 ? (
          <p className="text-sm text-fg-muted">{t('teamEmpty')}</p>
        ) : (
          team.map((member) => (
            <Checkbox
              key={member.workerId}
              label={toldApart(member)}
              checked={ticked(draft, member)}
              onChange={(event) => set({ changed: { ...draft.changed, [member.workerId]: event.target.checked } })}
            />
          ))
        )}
        {members.some((member) => member.alike && ticked(draft, member)) && <p className="text-xs">{tCommon('workerAlike')}</p>}
        {errorOf('participants') && <p className="text-xs text-danger">{errorOf('participants')}</p>}
      </fieldset>
      <TextArea label={t('notes')} value={draft.notes} onChange={(notes) => set({ notes })} error={errorOf('notes')} />
      {problems
        .filter((problem) => !PLACED.includes(problem.field))
        .map((problem) => (
          <Alert key={`${problem.field}-${problem.key}`} tone="danger">
            {say(problem)}
          </Alert>
        ))}
      {forbidden && <Alert tone="danger">{t('errors.forbidden')}</Alert>}
      {create.isError && !forbidden && fromApi.length === 0 && <Alert tone="danger">{t('failed')}</Alert>}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={() => onDone()}>
          {t('cancel')}
        </Button>
        <Button type="submit" variant="primary" loading={create.isPending}>
          {t('save')}
        </Button>
      </div>
    </form>
  );
}
