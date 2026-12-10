'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { ControlResult, Permission, PROGRESS_ERRORS, type IMyWorksite, type IWorksiteTask } from '@chantia/shared';
import { ApiError } from '@/shared/api/http-client';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  ButtonLink,
  Card,
  CardBody,
  Cover,
  EmptyState,
  Select,
  Skeleton,
  toneFor,
} from '@/shared/ui';
import { CalendarIcon, ChecklistIcon, WorksiteIcon } from '@/shared/lib/icons';
import { formatDate } from '@/shared/lib/format';
import { cn } from '@/shared/lib/cn';
import type { Locale } from '@/shared/i18n/config';
import { usePermission } from '@/features/auth';
import { usePlan, useUpdateProgress } from '../api/my-worksites.queries';
import { currentPhaseIndex, entryLines, HEALTH_TONE, siteDateTime, span } from '../model/my-worksites';
import { ControlCheckPanel, nowrap } from './control-check';
import { TaskTeam } from './task-team';
import { DoneBox } from './done-box';
import { DONE_READY, lineMode } from '../model/done';

type Tab = 'overview' | 'progress' | 'tasks';

function Stat({
  label,
  value,
  sub,
  danger,
}: {
  label: string;
  value: ReactNode;
  sub: ReactNode;
  danger?: boolean;
}) {
  // A tile, not a `Card`: it sits inside the profile card, and a card in a card
  // draws two borders for one thing.
  return (
    <div className="min-w-0 rounded-xl bg-surface px-3 py-2.5">
      <p className="text-xs text-fg-muted">{label}</p>
      <p className={cn('text-[22px] font-semibold tabular-nums', danger && 'text-danger-on-subtle')}>
        {value}
      </p>
      <p className="truncate text-xs text-fg-muted">{sub}</p>
    </div>
  );
}

function Phases({ worksite }: { worksite: IMyWorksite }) {
  const t = useTranslations('myWorksites');
  const current = currentPhaseIndex(worksite);
  if (worksite.phases.length === 0) {
    return <p className="text-sm text-fg-muted">{t('noPlan')}</p>;
  }
  const window = {
    start: worksite.plannedStartDate ?? worksite.phases[0]?.plannedStart ?? null,
    end: worksite.plannedEndDate ?? worksite.phases.at(-1)?.plannedEnd ?? null,
  };
  return (
    <ul className="flex flex-col gap-1.5" dir="ltr">
      {worksite.phases.map((phase, index) => {
        const bar = span(phase.plannedStart, phase.plannedEnd, window);
        return (
          <li
            key={`${phase.label}-${index}`}
            className="grid grid-cols-[7rem_minmax(0,1fr)_2.5rem] items-center gap-2.5 sm:grid-cols-[12rem_minmax(0,1fr)_3rem]"
          >
            <span dir="auto" title={phase.label} className="truncate text-sm">
              {phase.label}
            </span>
            <div className="relative h-[22px] rounded bg-surface-muted">
              {bar && (
                <span
                  className={cn(
                    'absolute inset-y-[5px] rounded-sm',
                    phase.progress >= 100
                      ? 'bg-primary'
                      : index === current
                        ? worksite.health === 'late'
                          ? 'bg-danger'
                          : 'bg-primary'
                        : 'bg-fg-subtle',
                  )}
                  style={{ left: `${bar.left}%`, width: `${Math.max(bar.width, 0.5)}%` }}
                />
              )}
            </div>
            <span className="text-end text-xs tabular-nums text-fg-muted">{phase.progress} %</span>
          </li>
        );
      })}
    </ul>
  );
}

function NextSteps({ worksite }: { worksite: IMyWorksite }) {
  const t = useTranslations('myWorksites');
  const locale = useLocale() as Locale;
  if (worksite.nextSteps.length === 0) {
    return <p className="text-sm text-fg-muted">{t('nothingNext')}</p>;
  }
  return (
    <ul>
      {worksite.nextSteps.map((step) => (
        <li
          key={`${step.label}-${step.plannedStart}`}
          className="flex items-center justify-between gap-3 border-t border-border py-3 first:border-t-0"
        >
          <div className="min-w-0">
            <p className="text-sm font-medium">{step.label}</p>
            <p className="text-sm text-fg-muted">{formatDate(step.plannedStart, locale)}</p>
          </div>
          {step.isControl && <Badge tone="signal">{t('control')}</Badge>}
        </li>
      ))}
    </ul>
  );
}


function ProgressEntry({ worksite }: { worksite: IMyWorksite }) {
  const t = useTranslations('myWorksites');
  const locale = useLocale() as Locale;
  // On this worksite: a right to record progress on another one does not open it here.
  const canRecord = usePermission(Permission.PROGRESS_RECORD, worksite.id);
  const plan = usePlan(worksite.id);
  const update = useUpdateProgress();
  const [phaseIndex, setPhaseIndex] = useState(() => currentPhaseIndex(worksite));
  const [draft, setDraft] = useState<Record<string, number>>({});
  // What was last sent for a line: released, then blurred, the same value goes once —
  // sent twice from the same read, the second would be refused as changed by the first.
  const sent = useRef<Record<string, number>>({});

  if (plan.isPending) {
    return <Skeleton className="h-40 w-full" />;
  }
  const phases = plan.data?.tasks ?? [];
  if (phases.length === 0) {
    return (
      <EmptyState
        title={t('noPlanTitle')}
        description={t('noPlanDescription')}
        action={<ButtonLink href="/planning">{t('openPlanning')}</ButtonLink>}
      />
    );
  }
  const phase: IWorksiteTask | undefined = phases[Math.min(phaseIndex, phases.length - 1)];
  const forget = (lineId: string) => {
    delete sent.current[lineId];
    setDraft(({ [lineId]: _dropped, ...rest }) => rest);
  };
  const save = (line: IWorksiteTask) => {
    const value = draft[line.id];
    if (value === undefined || value === line.progress || sent.current[line.id] === value) {
      return;
    }
    sent.current[line.id] = value;
    update.mutate(
      { taskId: line.id, progress: value, previousProgress: line.progress },
      {
        // Read again by then: the line shows what the API holds.
        onSuccess: () => forget(line.id),
        onError: (error) => {
          // Changed meanwhile by someone else, or the line is done (410, taken over at 100): what the API holds
          // is shown, read again — nothing of this one kept.
          if (error instanceof ApiError && (error.fields ?? []).some((field) => field.code === PROGRESS_ERRORS.progressChanged || field.code === PROGRESS_ERRORS.manualRemoved)) {
            forget(line.id);
          } else {
            delete sent.current[line.id];
          }
        },
      },
    );
  };

  return (
    <div className="flex flex-col gap-section">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-60 flex-1 sm:max-w-sm">
          <Select
            label={t('phase')}
            options={phases.map((p, index) => ({
              value: String(index),
              label: `${p.label} · ${p.progress} %`,
            }))}
            value={String(phaseIndex)}
            onChange={(event) => setPhaseIndex(Number(event.target.value))}
          />
        </div>
        <p className="text-sm text-fg-muted">{t(DONE_READY ? 'done.hint' : 'progressHint')}</p>
      </div>
      {update.isError && (
        <Alert tone="danger">
          {update.error instanceof ApiError && update.error.status === 404
            ? t('progressForbidden')
            : update.error instanceof ApiError && (update.error.fields ?? []).some((field) => field.code === PROGRESS_ERRORS.progressChanged)
              ? t('progressChanged')
            : update.error instanceof ApiError && (update.error.fields ?? []).some((field) => field.code === PROGRESS_ERRORS.manualRemoved)
              ? t('progressManualRemoved')
            : update.error instanceof ApiError && (update.error.fields ?? []).some((field) => field.code === PROGRESS_ERRORS.controlByCheck)
              ? t('progressByCheck')
              : t('saveError')}
        </Alert>
      )}
      {phase &&
        entryLines(phase).map(({ task, lines }) => (
          <div key={task.id} className="flex flex-col gap-3">
            <div className="flex items-baseline justify-between gap-3">
              <h3 className="font-semibold">{task.label}</h3>
              <span className="text-lg font-semibold tabular-nums">{task.progress} %</span>
            </div>
            {lines.map((line) => {
              const value = draft[line.id] ?? line.progress;
              const mode = lineMode(line, DONE_READY);
              // Linked to the contract: its progress is its quantities', entered elsewhere.
              const measured = mode === 'measured';
              // A control goes to 100 % by a check accepted on the site, never by hand (docs/02 §6).
              const byCheck = mode === 'control';
              return (
                <div key={line.id} className="flex flex-col gap-1 border-t border-border pt-3">
                  <div className="flex justify-between gap-3 text-sm">
                    <label htmlFor={`progress-${line.id}`} className="font-medium">
                      {line.label}
                      {line.isControl && (
                        <Badge tone="signal" className="ms-2">
                          {t('control')}
                        </Badge>
                      )}
                    </label>
                    <span className="tabular-nums">{value} %</span>
                  </div>
                  {measured && !DONE_READY && <p className="text-xs text-fg-muted">{t('progressFromQuantities')}</p>}
                  {byCheck && <p className="text-xs text-fg-muted">{t('progressByCheck')}</p>}
                  {byCheck && line.lastCheck && (
                    <p className="text-xs">
                      <Badge tone={line.lastCheck.result === ControlResult.ACCEPTED ? 'success' : 'danger'}>
                        {t(line.lastCheck.result === ControlResult.ACCEPTED ? 'checkAccepted' : 'checkRefused')}
                      </Badge>{' '}
                      {t.rich('checkBy', { name: line.lastCheck.checkedByLabel, date: siteDateTime(line.lastCheck.checkedAt, locale), when: nowrap })}
                      {line.lastCheck.comment && <span className="text-fg-muted"> — {line.lastCheck.comment}</span>}
                    </p>
                  )}
                  {mode !== 'slider' && mode !== 'control' && DONE_READY ? (
                    <DoneBox line={line} worksiteId={worksite.id} mode={mode} busy={plan.isFetching} />
                  ) : (
                  <input
                    id={`progress-${line.id}`}
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={value}
                    // Held while a value goes and the plan is read again: moved meanwhile, it would
                    // go with the progress read before, and be refused as changed by its own.
                    disabled={!canRecord || measured || byCheck || update.isPending || plan.isFetching}
                    onChange={(event) =>
                      setDraft((current) => ({ ...current, [line.id]: Number(event.target.value) }))
                    }
                    onPointerUp={() => save(line)}
                    onKeyUp={() => save(line)}
                    onBlur={() => save(line)}
                    className="h-6 w-full accent-primary disabled:opacity-60"
                  />
                  )}
                  {/* Under its progress bar: checked here too, with its photos — and its history, newest first (docs/02 §3.6). */}
                  {byCheck && <ControlCheckPanel worksiteId={worksite.id} taskId={line.id} label={line.label} canRecord={canRecord} />}
                </div>
              );
            })}
          </div>
        ))}
    </div>
  );
}

const TABS: Tab[] = ['overview', 'progress', 'tasks'];

/**
 * The current worksite's home, read like a profile: a band across the top,
 * its round face overlapping it, who it is for, four figures, then where it
 * stands, its progress and who works on which task.
 *
 * The worksite comes from the route, which reads the current one: this page
 * never chooses which worksite it is about.
 */
/**
 * `deadline`: the market's last day, from the contract feature — handed in by
 * the route, where features meet (docs/13).
 */
export function WorksiteHome({ worksite, deadline }: { worksite: IMyWorksite; deadline?: ReactNode }) {
  const t = useTranslations('myWorksites');
  const locale = useLocale() as Locale;
  // On this worksite: a right to record progress on another one does not open it here.
  const canRecord = usePermission(Permission.PROGRESS_RECORD, worksite.id);
  // `/#tasks` opens on who works where: where the team screen sends whoever staffs the worksite.
  const [tab, setTab] = useState<Tab>(() =>
    typeof window !== 'undefined' && window.location.hash === '#tasks' ? 'tasks' : 'overview',
  );
  // A `/#tasks` link followed while already here changes only the hash: no new page, the same state.
  useEffect(() => {
    const onHash = () => {
      if (window.location.hash === '#tasks') {
        setTab('tasks');
      }
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  // A tab chosen by hand drops `#tasks` from the address: the next `/#tasks` followed is a change again.
  const go = (to: Tab) => {
    if (window.location.hash !== '') {
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    }
    setTab(to);
  };

  const next = worksite.nextSteps[0];
  // The same tone as its card in « Mes chantiers »: one worksite, one colour.
  const tone = toneFor(worksite.id);
  const enterProgress = (
    <Button variant="primary" className="w-full sm:w-auto" onClick={() => go('progress')}>
      <ChecklistIcon className="size-4 shrink-0" aria-hidden />
      {t('enterProgress')}
    </Button>
  );

  return (
    <section className="flex flex-col gap-5">
      {/* The page reads as a profile: a band across the top, the worksite's
        * round face overlapping it, who it is for, four figures, then its
        * sections as tabs along the bottom of the same card. */}
      <Card className="overflow-hidden rounded-2xl">
        <Cover tone={tone} className="h-28 sm:h-40">
          <WorksiteIcon className="absolute end-6 top-4 size-20 opacity-20 sm:size-28" aria-hidden />
        </Cover>

        <div className="flex flex-col gap-4 px-4 pb-4 sm:px-6">
          <div className="-mt-10 flex flex-wrap items-end justify-between gap-3 sm:-mt-12">
            <Avatar
              name={worksite.name}
              tone={tone}
              size="xl"
              decorative
              // `relative`: the cover is positioned, and would otherwise paint over it.
              className="relative border-4 border-surface-raised sm:size-24 sm:text-3xl"
            />
            <div className="flex flex-wrap gap-2">
              <ButtonLink href="/planning">
                <CalendarIcon className="size-4 shrink-0" aria-hidden />
                {t('openPlanning')}
              </ButtonLink>
              {canRecord && <div className="hidden sm:block">{enterProgress}</div>}
            </div>
          </div>

          <header className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-sm text-fg-muted">{worksite.code}</span>
              <Badge tone={HEALTH_TONE[worksite.health]} dot>
                {t(`health.${worksite.health}`)}
              </Badge>
            </div>
            <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">{worksite.name}</h1>
            <p className="text-fg-muted">{worksite.client ?? t('noClient')}</p>
            {deadline}
          </header>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat
              label={t('statProgress')}
              value={`${worksite.progress} %`}
              sub={t('statPlanned', { percent: worksite.plannedProgress })}
            />
            <Stat
              label={t('statDelay')}
              value={worksite.delayDays > 0 ? t('days', { count: worksite.delayDays }) : t('noDelay')}
              sub={worksite.phases[currentPhaseIndex(worksite)]?.label ?? '—'}
              danger={worksite.delayDays > 0}
            />
            <Stat
              label={t('statNext')}
              value={next ? formatDate(next.plannedStart, locale) : '—'}
              sub={next?.label ?? t('nothingNext')}
            />
            <Stat label={t('statTeam')} value={worksite.memberCount} sub={t('statTeamSub')} />
          </div>
        </div>

        <div
          role="tablist"
          aria-label={t('sections')}
          className="flex gap-1 overflow-x-auto border-t border-border px-2 sm:px-4"
        >
          {TABS.map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => go(key)}
              className={cn(
                'flex h-12 shrink-0 items-center gap-2 border-b-[3px] px-3 text-sm font-semibold',
                tab === key
                  ? 'border-primary text-primary-on-subtle'
                  : 'border-transparent text-fg-muted hover:text-fg',
              )}
            >
              {t(`tab.${key}`)}
            </button>
          ))}
        </div>
      </Card>

      {tab === 'overview' ? (
        <div className="grid items-start gap-stack xl:grid-cols-5">
          <Card className="xl:col-span-3">
            <CardBody className="flex flex-col gap-3">
              <h2 className="font-semibold">{t('phases')}</h2>
              <Phases worksite={worksite} />
            </CardBody>
          </Card>
          <Card className="xl:col-span-2">
            <CardBody>
              <h2 className="mb-1 font-semibold">{t('todoTitle')}</h2>
              <NextSteps worksite={worksite} />
            </CardBody>
          </Card>
        </div>
      ) : (
        <Card>
          <CardBody>
            {tab === 'progress' && <ProgressEntry worksite={worksite} />}
            {tab === 'tasks' && <TaskTeam worksite={worksite} />}
          </CardBody>
        </Card>
      )}

      {canRecord && (
        <div className="sticky bottom-0 -mx-gutter border-t border-border bg-surface-raised p-3 sm:hidden">
          {enterProgress}
        </div>
      )}
    </section>
  );
}
