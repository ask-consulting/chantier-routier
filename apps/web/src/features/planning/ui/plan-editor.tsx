'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { PLAN_LABEL_MAX, PlanNodeLevel, type IWorksiteTask } from '@chantia/shared';
import { Alert, Button, Field } from '@/shared/ui';
import { CalendarIcon, CreateIcon, EditIcon } from '@/shared/lib/icons';
import { useAddWorksiteTask, useUpdateWorksiteTask, useWorksitePlan } from '../api/planning.queries';
import { editErrorKey } from '../model/plan-edit';

/** A name inside a sentence: isolated, so a Latin label keeps its place in an Arabic one. */
const isolated = (label: string) => `\u2068${label}\u2069`;

/** What is added under a line of this level; a subtask has nothing under it. */
const CHILD_OF: Partial<Record<PlanNodeLevel, 'task' | 'subtask'>> = {
  [PlanNodeLevel.PHASE]: 'task',
  [PlanNodeLevel.TASK]: 'subtask',
};

/**
 * A field that adds a line, left open once it is added, for the next one
 * (docs/22). `parent` null: a phase — on a worksite with no planning yet, the
 * first one starts it.
 */
function AddLine({ worksiteId, parent, kind, autoFocus }: { worksiteId: string; parent: IWorksiteTask | null; kind: 'phase' | 'task' | 'subtask'; autoFocus?: boolean }) {
  const t = useTranslations('planning');
  const add = useAddWorksiteTask(worksiteId);
  const plan = useWorksitePlan(worksiteId);
  const [label, setLabel] = useState('');
  const error = add.isError ? editErrorKey(add.error) : null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = label.trim();
    if (trimmed === '') {
      return;
    }
    // No `afterId`: left out, the line goes last among its siblings.
    add.mutate(
      { label: trimmed, ...(parent ? { parentId: parent.id } : {}) },
      {
        onSuccess: () => setLabel(''),
        onError: (refused) => {
          if (editErrorKey(refused) === 'changed') {
            void plan.refetch();
          }
        },
      },
    );
  };

  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={submit}>
      <Field
        className="min-w-0 flex-1"
        label={parent ? t(`edit.new.${kind}Under`, { parent: isolated(parent.label) }) : t('edit.new.phase')}
        value={label}
        maxLength={PLAN_LABEL_MAX}
        autoFocus={autoFocus}
        onChange={(event) => setLabel(event.target.value)}
        error={error ? t(`editErrors.${error}`, { label: isolated(parent?.label ?? '') }) : undefined}
      />
      <Button type="submit" variant="secondary" disabled={label.trim() === '' || add.isPending} loading={add.isPending}>
        {t('edit.add')}
      </Button>
    </form>
  );
}

/** A label changed in place: Enter keeps it, Escape leaves it as it was; an empty one is not sent. */
function Rename({ worksiteId, task, onDone }: { worksiteId: string; task: IWorksiteTask; onDone: () => void }) {
  const t = useTranslations('planning');
  const update = useUpdateWorksiteTask(worksiteId);
  const [label, setLabel] = useState(task.label);
  const error = update.isError ? editErrorKey(update.error) : null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = label.trim();
    if (trimmed === '' || trimmed === task.label) {
      onDone();
      return;
    }
    update.mutate({ id: task.id, data: { label: trimmed } }, { onSuccess: onDone });
  };

  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={submit}>
      <Field
        className="min-w-0 flex-1"
        label={t('edit.renameLabel', { label: isolated(task.label) })}
        value={label}
        maxLength={PLAN_LABEL_MAX}
        autoFocus
        onChange={(event) => setLabel(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            onDone();
          }
        }}
        error={error ? t(`editErrors.${error}`, { label: isolated(task.label) }) : undefined}
      />
      <Button type="submit" variant="primary" size="sm" loading={update.isPending}>
        {t('save')}
      </Button>
      <Button size="sm" onClick={onDone}>
        {t('cancel')}
      </Button>
    </form>
  );
}

function Line({
  worksiteId,
  task,
  renaming,
  adding,
  onRename,
  onAdd,
  onDates,
}: {
  worksiteId: string;
  task: IWorksiteTask;
  renaming: string | null;
  adding: string | null;
  onRename: (id: string | null) => void;
  onAdd: (id: string | null) => void;
  onDates: (task: IWorksiteTask) => void;
}) {
  const t = useTranslations('planning');
  const child = CHILD_OF[task.level];
  return (
    <li className="flex flex-col gap-2">
      {renaming === task.id ? (
        <Rename worksiteId={worksiteId} task={task} onDone={() => onRename(null)} />
      ) : (
        <div className="flex min-w-0 items-center gap-1">
          <span className={task.level === PlanNodeLevel.PHASE ? 'min-w-0 flex-1 truncate font-semibold' : 'min-w-0 flex-1 truncate'}>{task.label}</span>
          <Button size="sm" variant="ghost" aria-label={t('edit.rename', { label: task.label })} onClick={() => onRename(task.id)}>
            <EditIcon className="size-4" aria-hidden />
          </Button>
          {/* Only a lowest line has dates of its own; a planning started from nothing has none, and no
            * chart to reach them from. */}
          {task.children.length === 0 && (
            <Button size="sm" variant="ghost" aria-label={t('editDates', { label: task.label })} onClick={() => onDates(task)}>
              <CalendarIcon className="size-4" aria-hidden />
            </Button>
          )}
          {child && (
            <Button size="sm" variant="ghost" aria-label={t(`edit.addUnder.${child}`, { label: task.label })} onClick={() => onAdd(task.id)}>
              <CreateIcon className="size-4" aria-hidden />
            </Button>
          )}
        </div>
      )}
      {(task.children.length > 0 || adding === task.id) && (
        // Inline-start: in Arabic the lines step in from the right.
        <ul className="flex flex-col gap-2 border-s border-border ps-4">
          {task.children.map((sub) => (
            <Line key={sub.id} worksiteId={worksiteId} task={sub} renaming={renaming} adding={adding} onRename={onRename} onAdd={onAdd} onDates={onDates} />
          ))}
          {adding === task.id && child && (
            <li>
              <AddLine worksiteId={worksiteId} parent={task} kind={child} autoFocus />
            </li>
          )}
        </ul>
      )}
    </li>
  );
}

/**
 * The planning in edit mode (docs/22): every line renamed in place, a line
 * added under a phase or a task, a phase added at the end. Each change is sent
 * at once — « Terminé » has nothing left to save.
 */
export function PlanEditor({
  worksiteId,
  tasks,
  onDone,
  onDates,
  startEmpty = false,
}: {
  worksiteId: string;
  tasks: readonly IWorksiteTask[];
  onDone: () => void;
  onDates: (task: IWorksiteTask) => void;
  startEmpty?: boolean;
}) {
  const t = useTranslations('planning');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    // Entered by a button that is gone now: focus goes to what replaced it.
    if (!startEmpty) {
      heading.current?.focus();
    }
  }, [startEmpty]);

  return (
    <section className="flex flex-col gap-4" aria-labelledby="plan-editor-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="plan-editor-title" ref={heading} tabIndex={-1} className="font-semibold outline-none">
          {t('edit.title')}
        </h3>
        <Button variant="primary" onClick={onDone}>
          {t('edit.done')}
        </Button>
      </div>
      {tasks.length === 0 && <Alert tone="info">{t('edit.emptyHint')}</Alert>}
      {tasks.length > 0 && (
        <ul className="flex flex-col gap-3">
          {tasks.map((task) => (
            <Line
              key={task.id}
              worksiteId={worksiteId}
              task={task}
              renaming={renaming}
              adding={adding}
              onRename={(id) => {
                setAdding(null);
                setRenaming(id);
              }}
              onAdd={(id) => {
                setRenaming(null);
                setAdding(id);
              }}
              onDates={onDates}
            />
          ))}
        </ul>
      )}
      <AddLine worksiteId={worksiteId} parent={null} kind="phase" autoFocus={startEmpty} />
    </section>
  );
}
