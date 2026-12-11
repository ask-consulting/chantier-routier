'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { TASK_LINK_LAG_MAX, TASK_LINK_LAG_MIN, type ITaskLink, type IWorksiteTask } from '@chantia/shared';
import { Alert, Button, Dialog, Field, Select } from '@/shared/ui';
import { useCreateTaskLink, useDeleteTaskLink } from '../api/planning.queries';
import { linkErrorKey, lowestLines } from '../model/links';

/** A name inside a sentence: isolated, so a Latin label keeps its place in an Arabic one. */
const isolated = (label: string) => `\u2068${label}\u2069`;

/**
 * « Après… » on a lowest line, in edit mode (docs/33 §3.6): what it waits for,
 * each taken off by a button, and a lowest line of the worksite to wait for,
 * with a lag in days. No drag and drop: a list and a field, by keyboard as by
 * finger. A loop, a link already there, a worksite completed: the API refuses,
 * and the dialog says it.
 */
export function LinkDialog({
  worksiteId,
  task,
  tasks,
  links,
  onClose,
}: {
  worksiteId: string;
  task: IWorksiteTask;
  tasks: readonly IWorksiteTask[];
  links: readonly ITaskLink[];
  onClose: () => void;
}) {
  const t = useTranslations('planning.links');
  const tPlan = useTranslations('planning');
  const create = useCreateTaskLink(worksiteId);
  const remove = useDeleteTaskLink(worksiteId);
  const lines = lowestLines(tasks);
  const labelOf = new Map(lines.map((line) => [line.id, line.label]));
  const waitsFor = links.filter((link) => link.successorId === task.id);
  const taken = new Set(waitsFor.map((link) => link.predecessorId));
  const options = lines.filter((line) => line.id !== task.id && !taken.has(line.id)).map((line) => ({ value: line.id, label: line.label }));
  const [predecessorId, setPredecessor] = useState('');
  const [lag, setLag] = useState('0');
  const lagDays = Number(lag);
  const lagValid = lag.trim() !== '' && Number.isInteger(lagDays) && lagDays >= TASK_LINK_LAG_MIN && lagDays <= TASK_LINK_LAG_MAX;
  const refused = create.isError ? linkErrorKey(create.error) : remove.isError ? linkErrorKey(remove.error) : null;

  const add = () => {
    remove.reset();
    create.mutate(
      { predecessorId, successorId: task.id, lagDays },
      {
        onSuccess: () => {
          setPredecessor('');
          setLag('0');
        },
      },
    );
  };

  return (
    <Dialog
      open
      title={t('title', { label: isolated(task.label) })}
      closeLabel={tPlan('close')}
      busy={create.isPending || remove.isPending}
      onClose={onClose}
      footer={<Button onClick={onClose}>{tPlan('close')}</Button>}
    >
      <div className="flex flex-col gap-stack">
        {waitsFor.length === 0 ? (
          <p className="text-sm text-fg-muted">{t('none')}</p>
        ) : (
          <ul className="flex flex-col gap-2" aria-label={t('waitsFor')}>
            {waitsFor.map((link) => {
              const label = labelOf.get(link.predecessorId) ?? '';
              return (
                <li key={link.id} className="flex min-w-0 items-center gap-2">
                  <span dir="auto" className="min-w-0 flex-1 truncate">
                    {label}
                  </span>
                  {link.lagDays !== 0 && <span className="shrink-0 text-sm text-fg-muted">{t('lagShort', { days: link.lagDays })}</span>}
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={remove.isPending}
                    aria-label={t('remove', { label: isolated(label) })}
                    onClick={() => {
                      create.reset();
                      remove.mutate(link.id);
                    }}
                  >
                    {t('removeShort')}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}

        <form
          className="flex flex-col gap-stack"
          onSubmit={(event) => {
            event.preventDefault();
            if (predecessorId !== '' && lagValid) {
              add();
            }
          }}
        >
          <Select
            label={t('after')}
            value={predecessorId}
            onChange={(event) => setPredecessor(event.target.value)}
            options={[{ value: '', label: t('choose') }, ...options]}
          />
          <Field
            label={t('lag')}
            hint={t('lagHint', { min: TASK_LINK_LAG_MIN, max: TASK_LINK_LAG_MAX })}
            type="number"
            inputMode="numeric"
            step={1}
            min={TASK_LINK_LAG_MIN}
            max={TASK_LINK_LAG_MAX}
            value={lag}
            error={lag.trim() !== '' && !lagValid ? t('errors.lag', { min: TASK_LINK_LAG_MIN, max: TASK_LINK_LAG_MAX }) : undefined}
            onChange={(event) => setLag(event.target.value)}
          />
          <div>
            <Button type="submit" variant="primary" disabled={predecessorId === '' || !lagValid || create.isPending}>
              {t('add')}
            </Button>
          </div>
        </form>

        {refused && (
          <Alert tone="danger">
            {refused.key === 'cycle'
              ? t('errors.cycle', {
                  path: [...(refused.path ?? []).map((label) => `« ${isolated(label)} »`), ...(refused.truncated ? ['…'] : [])].join(' → '),
                })
              : t(`errors.${refused.key}`, { min: TASK_LINK_LAG_MIN, max: TASK_LINK_LAG_MAX })}
          </Alert>
        )}
      </div>
    </Dialog>
  );
}
