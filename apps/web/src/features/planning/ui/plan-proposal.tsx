'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  PLAN_EDIT_ERRORS,
  PLAN_PROPOSAL_ERRORS,
  PLAN_PROPOSAL_FAMILIES,
  PLAN_PROPOSAL_LIMITS,
  PLAN_LABEL_MAX,
  type IPlanProposal,
  type IProposedSkip,
  type IProposedTask,
} from '@chantia/shared';
import { ApiError } from '@/shared/api/http-client';
import { Alert, Button, EmptyState, Field, Select, Skeleton } from '@/shared/ui';
import { useCreatePlanFromProposal, usePlanProposal } from '../api/planning.queries';
import {
  addPhase,
  draftOf,
  draftProblems,
  inputOf,
  movePhase,
  moveTask,
  removePhase,
  removeTask,
  renamePhase,
  renameTask,
  restoreTask,
  taskToPhase,
  type DraftPhase,
  type ProposalDraft,
} from '../model/proposal';

/** « 120 m² », one amount read left to right in either language; the unit as the schedule writes it. */
const amount = (task: Pick<IProposedTask, 'quantity' | 'unit'>) => `\u2066${task.quantity}\u00a0${task.unit}\u2069`;

/** A 400's line, by the key the API names (`params.key`), and the code under `planning.proposal.errors`. */
type Refusal =
  | { kind: 'changed' | 'exists' | 'completed' | 'failed' }
  | { kind: 'line'; key: string; code: string }
  /** A 400 on the whole proposal, no line named: `emptyContract`, `tooManyLines`. */
  | { kind: 'whole'; code: 'emptyContract' | 'tooManyLines' };

function refusalOf(error: unknown): Refusal {
  const field = error instanceof ApiError ? error.fields?.[0] : undefined;
  switch (field?.code) {
    case PLAN_PROPOSAL_ERRORS.contractChanged:
      return { kind: 'changed' };
    case PLAN_PROPOSAL_ERRORS.planExists:
      return { kind: 'exists' };
    case PLAN_EDIT_ERRORS.worksiteCompleted:
    case 'form.errors.worksiteCompleted':
      return { kind: 'completed' };
    case PLAN_PROPOSAL_ERRORS.emptyContract:
      return { kind: 'whole', code: 'emptyContract' };
    case PLAN_PROPOSAL_ERRORS.tooManyLines:
      return { kind: 'whole', code: 'tooManyLines' };
  }
  const key = (field?.params as { key?: unknown } | undefined)?.key;
  const code = Object.entries(PLAN_PROPOSAL_ERRORS).find(([, value]) => value === field?.code)?.[0];
  return typeof key === 'string' && code ? { kind: 'line', key, code } : { kind: 'failed' };
}

/**
 * The planning proposed from the worksite's schedule (docs/28, step 1): a
 * phase per family of items, a task per item, to rename, move or take out
 * before creating it in one go. Nothing is written until « Créer ».
 */
export function PlanProposal({ worksiteId, onDone, onCompleted }: { worksiteId: string; onDone: () => void; onCompleted: () => void }) {
  const t = useTranslations('planning.proposal');
  const proposal = usePlanProposal(worksiteId);
  // Said over a new proposal: the schedule changed while the person worked on the last one.
  const [changed, setChanged] = useState(false);

  if (proposal.isPending || proposal.isRefetching) {
    return <Skeleton className="h-40 w-full" />;
  }
  if (proposal.isError) {
    return <Alert tone="danger">{t('loadError')}</Alert>;
  }
  if (proposal.data.phases.length === 0) {
    return (
      <div className="flex flex-col gap-3">
        <EmptyState title={t('emptyTitle')} description={t('emptyDescription')} />
        <SkippedItems skipped={proposal.data.skipped} />
        <div>
          <Button onClick={onDone}>{t('back')}</Button>
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      {changed && <Alert tone="info">{t('contractChanged')}</Alert>}
      {/* Keyed by the schedule read: a new proposal starts a new draft. */}
      <ProposalEditor
        key={proposal.data.contractVersion}
        worksiteId={worksiteId}
        proposal={proposal.data}
        onChanged={() => {
          setChanged(true);
          void proposal.refetch();
        }}
        onDone={onDone}
        onCompleted={onCompleted}
      />
    </div>
  );
}

function ProposalEditor({
  worksiteId,
  proposal,
  onChanged,
  onDone,
  onCompleted,
}: {
  worksiteId: string;
  proposal: IPlanProposal;
  onChanged: () => void;
  onDone: () => void;
  onCompleted: () => void;
}) {
  const t = useTranslations('planning.proposal');
  const planning = useTranslations('planning');
  const families = useTranslations('planning.proposal.families');
  const create = useCreatePlanFromProposal(worksiteId);
  const [draft, setDraft] = useState<ProposalDraft>(() =>
    draftOf(proposal, (key) => {
      const family = PLAN_PROPOSAL_FAMILIES.find((one) => key === `family:${one}`);
      return family ? families(family) : undefined;
    }),
  );
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const problems = draftProblems(draft);
  const newPhase = (): DraftPhase => ({ key: `new:${crypto.randomUUID()}`, label: t('newPhase'), tasks: [] });
  const edit = (next: ProposalDraft) => {
    setDraft(next);
    setRefusal(null);
  };

  const submit = () =>
    create.mutate(inputOf(draft), {
      onSuccess: onDone,
      onError: (error) => {
        const found = refusalOf(error);
        if (found.kind === 'changed') {
          onChanged();
        } else if (found.kind === 'exists') {
          // Started meanwhile by someone else: theirs is shown, never merged with this one.
          onDone();
        } else if (found.kind === 'completed') {
          onCompleted();
        } else {
          setRefusal(found);
        }
      },
    });

  /** What is wrong with a line: found here before sending, or named by the API. */
  const lineError = (key: string) => {
    const own = problems.lines.get(key);
    if (own) {
      return t(`errors.${own}`, { max: PLAN_LABEL_MAX });
    }
    return refusal?.kind === 'line' && refusal.key === key ? t(`errors.${refusal.code}`) : undefined;
  };
  const phaseOptions = draft.phases.map((phase) => ({ value: phase.key, label: phase.label.trim() || t('unnamed') }));

  return (
    <div className="flex flex-col gap-section">
      <p className="text-sm text-fg-muted">{t('hint')}</p>
      {/* Each line names the work: its name stays in the activity feed, frozen (docs/26 §1). */}
      <p className="text-sm text-fg-muted">{planning('nameHint')}</p>
      {draft.phases.map((phase, index) => (
        <section key={phase.key} aria-label={phase.label.trim() || t('unnamed')} className="flex flex-col gap-3 rounded-card border border-border p-3">
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-60 flex-1">
              <Field label={t('phaseLabel')} value={phase.label} maxLength={PLAN_LABEL_MAX + 20} error={lineError(phase.key)} onChange={(event) => edit(renamePhase(draft, phase.key, event.target.value))} />
            </div>
            <Button size="sm" variant="ghost" disabled={index === 0} aria-label={t('phaseUp', { label: phase.label.trim() || t('unnamed') })} onClick={() => edit(movePhase(draft, phase.key, -1))}>
              ↑
            </Button>
            <Button size="sm" variant="ghost" disabled={index === draft.phases.length - 1} aria-label={t('phaseDown', { label: phase.label.trim() || t('unnamed') })} onClick={() => edit(movePhase(draft, phase.key, 1))}>
              ↓
            </Button>
            {/* An empty phase only: its tasks are never lost with it. */}
            {phase.tasks.length === 0 && (
              <Button size="sm" variant="ghost" onClick={() => edit(removePhase(draft, phase.key))}>
                {t('removePhase')}
              </Button>
            )}
          </div>
          {phase.tasks.length === 0 ? (
            <p className="text-sm text-fg-muted">{t('emptyPhase')}</p>
          ) : (
            <ol className="flex flex-col gap-2">
              {phase.tasks.map((task, position) => (
                <li key={task.key} className="flex flex-wrap items-end gap-2 border-t border-border pt-2">
                  <div className="min-w-60 flex-1">
                    <Field
                      label={t('taskLabel', { number: task.number })}
                      hint={amount(task)}
                      value={task.label}
                      maxLength={PLAN_LABEL_MAX + 20}
                      error={lineError(task.key)}
                      onChange={(event) => edit(renameTask(draft, task.key, event.target.value))}
                    />
                  </div>
                  <div className="w-44">
                    <Select label={t('taskPhase')} options={phaseOptions} value={phase.key} onChange={(event) => edit(taskToPhase(draft, task.key, event.target.value))} />
                  </div>
                  <Button size="sm" variant="ghost" disabled={position === 0} aria-label={t('taskUp', { label: task.label.trim() || task.number })} onClick={() => edit(moveTask(draft, task.key, -1))}>
                    ↑
                  </Button>
                  <Button size="sm" variant="ghost" disabled={position === phase.tasks.length - 1} aria-label={t('taskDown', { label: task.label.trim() || task.number })} onClick={() => edit(moveTask(draft, task.key, 1))}>
                    ↓
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => edit(removeTask(draft, task.key))}>
                    {t('removeTask')}
                  </Button>
                </li>
              ))}
            </ol>
          )}
        </section>
      ))}
      <div>
        <Button size="sm" onClick={() => edit(addPhase(draft, newPhase()))}>
          {t('addPhase')}
        </Button>
      </div>

      {draft.removed.length > 0 && (
        <section aria-label={t('removedTitle')} className="flex flex-col gap-2">
          <h4 className="text-sm font-medium">{t('removedTitle')}</h4>
          <ul className="flex flex-col gap-1 text-sm">
            {draft.removed.map((task) => (
              <li key={task.key} className="flex flex-wrap items-center gap-2">
                <span dir="auto">
                  {task.number} · {task.label} · {amount(task)}
                </span>
                <Button size="sm" variant="ghost" onClick={() => edit(restoreTask(draft, task.key, newPhase))}>
                  {t('restoreTask')}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <SkippedItems skipped={proposal.skipped} />

      {refusal?.kind === 'whole' && <Alert tone="danger">{t(`errors.${refusal.code}`, PLAN_PROPOSAL_LIMITS)}</Alert>}
      {refusal?.kind === 'failed' && <Alert tone="danger">{t('errors.failed')}</Alert>}
      {refusal?.kind === 'line' && <Alert tone="danger">{t('errors.lineRefused')}</Alert>}
      {problems.tooMany && <Alert tone="danger">{t('errors.tooManyLines', PLAN_PROPOSAL_LIMITS)}</Alert>}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" disabled={create.isPending || problems.lines.size > 0 || problems.tooMany || problems.empty} onClick={submit}>
          {t('create')}
        </Button>
        <Button onClick={onDone} disabled={create.isPending}>
          {t('cancel')}
        </Button>
        {draft.phases.some((phase) => phase.tasks.length === 0) && <span className="text-sm text-fg-muted">{t('emptyNotCreated')}</span>}
      </div>
    </div>
  );
}

/** The items given no task, read only, with why: none goes back in a phase at this step. */
function SkippedItems({ skipped }: { skipped: readonly IProposedSkip[] }) {
  const t = useTranslations('planning.proposal');
  if (skipped.length === 0) {
    return null;
  }
  return (
    <section aria-label={t('skippedTitle')} className="flex flex-col gap-1 text-sm text-fg-muted">
      <h4 className="font-medium text-fg">{t('skippedTitle')}</h4>
      <ul>
        {skipped.map((item) => (
          <li key={item.contractItemId} dir="auto">
            {item.number} · {item.label} — {t(`skipped.${item.reason}`)}
          </li>
        ))}
      </ul>
    </section>
  );
}
