'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { PLAN_LABEL_MAX, PlanNodeLevel, type IWorksiteTask } from '@chantia/shared';
import { Alert, Button, ConfirmDialog, Field } from '@/shared/ui';
import { CalendarIcon, CreateIcon, DeleteIcon, EditIcon } from '@/shared/lib/icons';
import { savedNothing } from '@/shared/lib/request-id';
import { useAddWorksiteTask, useDeleteWorksiteTask, useUpdateWorksiteTask, useWorksitePlan } from '../api/planning.queries';
import { PLAN_LINKS_READY } from '../model/links';
import { editErrorKey, linesBelow } from '../model/plan-edit';
import { LinkDialog } from './link-dialog';

/** A name inside a sentence: isolated, so a Latin label keeps its place in an Arabic one. */
const isolated = (label: string) => `\u2068${label}\u2069`;

/**
 * What follows a refusal, beyond saying it: a planning changed meanwhile is read
 * again; a worksite completed meanwhile ends the edit mode (docs/22).
 */
function afterRefusal(error: unknown, readPlan: () => unknown, onCompleted: () => void, onGone: () => void) {
  const key = editErrorKey(error);
  if (key === 'changed' || key === 'gone') {
    void readPlan();
  }
  // Said by the editor, not by the form or the dialog that closes with the line.
  if (key === 'gone') {
    onGone();
  }
  if (key === 'completed') {
    onCompleted();
  }
}

/** `adding` for the phase field at the end, opened from a task in use. */
const ROOT = '__end__';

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
function AddLine({
  worksiteId,
  parent,
  kind,
  autoFocus,
  onCompleted,
  onGone,
  beside,
}: {
  worksiteId: string;
  parent: IWorksiteTask | null;
  kind: 'phase' | 'task' | 'subtask';
  autoFocus?: boolean;
  onCompleted: () => void;
  onGone: () => void;
  /** Refused as `taskInUse`: where a line goes beside the parent instead — the field under the parent's own parent. */
  beside?: { label: string | null; open: () => void };
}) {
  const t = useTranslations('planning');
  const add = useAddWorksiteTask(worksiteId);
  const plan = useWorksitePlan(worksiteId);
  const [label, setLabel] = useState('');
  const error = !add.isError ? null : savedNothing(add.error) ? editErrorKey(add.error) : 'maybeAdded';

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
        onError: (refused) => afterRefusal(refused, plan.refetch, onCompleted, onGone),
      },
    );
  };

  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={submit}>
      <div className="min-w-0 flex-1">
        <Field
          label={parent ? t(`edit.new.${kind}Under`, { parent: isolated(parent.label) }) : t('edit.new.phase')}
          value={label}
          maxLength={PLAN_LABEL_MAX}
          // A line names the work: its name stays in the activity feed, frozen (docs/26 §1).
          hint={t('nameHint')}
          autoFocus={autoFocus}
          onChange={(event) => setLabel(event.target.value)}
          error={
            error && error !== 'gone'
              ? error === 'taskInUse' && beside
                ? t('editErrors.taskInUseBeside', { label: isolated(parent?.label ?? ''), parent: isolated(beside.label ?? '') })
                : t(`editErrors.${error}`, { label: isolated(parent?.label ?? '') })
              : undefined
          }
        />
      </div>
      <Button type="submit" variant="secondary" disabled={label.trim() === '' || add.isPending} loading={add.isPending}>
        {t('edit.add')}
      </Button>
      {error === 'taskInUse' && beside && (
        <Button size="sm" onClick={beside.open}>
          {beside.label ? t('edit.addBeside', { parent: isolated(beside.label) }) : t('edit.addBesideRoot')}
        </Button>
      )}
    </form>
  );
}

/** A label changed in place: Enter keeps it, Escape leaves it as it was; an empty one is not sent. */
function Rename({
  worksiteId,
  task,
  onDone,
  onCompleted,
  onGone,
}: {
  worksiteId: string;
  task: IWorksiteTask;
  onDone: () => void;
  onCompleted: () => void;
  onGone: () => void;
}) {
  const t = useTranslations('planning');
  const update = useUpdateWorksiteTask(worksiteId);
  const plan = useWorksitePlan(worksiteId);
  const [label, setLabel] = useState(task.label);
  const error = update.isError ? editErrorKey(update.error) : null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = label.trim();
    if (trimmed === '' || trimmed === task.label) {
      onDone();
      return;
    }
    update.mutate(
      { id: task.id, data: { label: trimmed } },
      {
        onSuccess: onDone,
        onError: (refused) =>
          afterRefusal(refused, plan.refetch, onCompleted, () => {
            onDone();
            onGone();
          }),
      },
    );
  };

  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={submit}>
      <div className="min-w-0 flex-1">
        <Field
          label={t('edit.renameLabel', { label: isolated(task.label) })}
          hint={t('nameHint')}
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
          error={error && error !== 'gone' ? t(`editErrors.${error}`, { label: isolated(task.label) }) : undefined}
        />
      </div>
      <Button type="submit" variant="primary" size="sm" loading={update.isPending}>
        {t('save')}
      </Button>
      <Button size="sm" onClick={onDone}>
        {t('cancel')}
      </Button>
    </form>
  );
}

/** Room kept for a button a line does not have: the icons stay in columns, line under line. */
const NoButton = () => <span aria-hidden className="inline-block h-8 w-[2.375rem] shrink-0" />;

function Line({
  worksiteId,
  task,
  parent,
  renaming,
  adding,
  onRename,
  onAdd,
  onDates,
  onDelete,
  onCompleted,
  onGone,
  onAfter,
}: {
  worksiteId: string;
  task: IWorksiteTask;
  /** The line it sits under; null for a phase. */
  parent: IWorksiteTask | null;
  renaming: string | null;
  adding: string | null;
  onRename: (id: string | null) => void;
  onAdd: (id: string | null) => void;
  onDates: (task: IWorksiteTask) => void;
  onDelete: (task: IWorksiteTask) => void;
  onCompleted: () => void;
  onGone: () => void;
  /** « Après… » on a lowest line (docs/33); absent behind PLAN_LINKS_READY. */
  onAfter?: (task: IWorksiteTask) => void;
}) {
  const t = useTranslations('planning');
  const child = CHILD_OF[task.level];
  const renameButton = useRef<HTMLButtonElement>(null);
  const wasRenaming = useRef(false);
  useEffect(() => {
    // Back from a rename — kept, cancelled, Escape: focus returns to the button that opened it.
    if (wasRenaming.current && renaming === null) {
      renameButton.current?.focus();
    }
    wasRenaming.current = renaming === task.id;
  }, [renaming, task.id]);
  return (
    <li className="flex flex-col gap-2">
      {renaming === task.id ? (
        <Rename worksiteId={worksiteId} task={task} onDone={() => onRename(null)} onCompleted={onCompleted} onGone={onGone} />
      ) : (
        <div className="flex min-w-0 items-center gap-1">
          <span className={task.level === PlanNodeLevel.PHASE ? 'min-w-0 flex-1 truncate font-semibold' : 'min-w-0 flex-1 truncate'}>{task.label}</span>
          <Button ref={renameButton} size="sm" variant="ghost" aria-label={t('edit.rename', { label: task.label })} onClick={() => onRename(task.id)}>
            <EditIcon className="size-4" aria-hidden />
          </Button>
          {/* Only a lowest line has dates of its own; a planning started from nothing has none, and no
            * chart to reach them from. */}
          {task.children.length === 0 ? (
            <Button size="sm" variant="ghost" aria-label={t('editDates', { label: task.label })} onClick={() => onDates(task)}>
              <CalendarIcon className="size-4" aria-hidden />
            </Button>
          ) : (
            <NoButton />
          )}
          {child ? (
            <Button size="sm" variant="ghost" aria-label={t(`edit.addUnder.${child}`, { label: task.label })} onClick={() => onAdd(task.id)}>
              <CreateIcon className="size-4" aria-hidden />
            </Button>
          ) : (
            <NoButton />
          )}
          <Button size="sm" variant="ghost" aria-label={t('edit.delete', { label: task.label })} onClick={() => onDelete(task)}>
            <DeleteIcon className="size-4" aria-hidden />
          </Button>
          {onAfter && task.children.length === 0 && (
            <Button size="sm" variant="ghost" aria-label={t('links.afterOf', { label: isolated(task.label) })} onClick={() => onAfter(task)}>
              {t('links.afterButton')}
            </Button>
          )}
        </div>
      )}
      {(task.children.length > 0 || adding === task.id) && (
        // Inline-start: in Arabic the lines step in from the right.
        <ul className="flex flex-col gap-2 border-s border-border ps-4">
          {task.children.map((sub) => (
            <Line
              key={sub.id}
              worksiteId={worksiteId}
              task={sub}
              parent={task}
              renaming={renaming}
              adding={adding}
              onRename={onRename}
              onAdd={onAdd}
              onDates={onDates}
              onDelete={onDelete}
              onCompleted={onCompleted}
              onGone={onGone}
              onAfter={onAfter}
            />
          ))}
          {adding === task.id && child && (
            <li>
              <AddLine
                worksiteId={worksiteId}
                parent={task}
                kind={child}
                autoFocus
                onCompleted={onCompleted}
                onGone={onGone}
                // In use: a line beside it instead — under its own parent, or a phase at the end.
                beside={{ label: parent?.label ?? null, open: () => onAdd(parent?.id ?? ROOT) }}
              />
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
  onCompleted,
  startEmpty = false,
}: {
  worksiteId: string;
  tasks: readonly IWorksiteTask[];
  onDone: () => void;
  onDates: (task: IWorksiteTask) => void;
  /** The worksite was completed meanwhile: the edit mode ends, and the screen says why. */
  onCompleted: () => void;
  startEmpty?: boolean;
}) {
  const t = useTranslations('planning');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [removing, setRemoving] = useState<IWorksiteTask | null>(null);
  const [after, setAfter] = useState<IWorksiteTask | null>(null);
  const [gone, setGone] = useState(false);
  const sayGone = () => setGone(true);
  const goneSaid = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The line the focus was on may be gone with the planning read again: the focus goes to what says so.
    if (gone) {
      goneSaid.current?.focus();
    }
  }, [gone]);
  const remove = useDeleteWorksiteTask(worksiteId);
  const plan = useWorksitePlan(worksiteId);
  const removeError = remove.isError ? editErrorKey(remove.error) : null;
  const below = removing ? linesBelow(removing) : 0;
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
      {/* Mounted empty, then filled: a live region already full when it appears is often not read. */}
      <div ref={goneSaid} role="status" tabIndex={-1} className="outline-none">
        {/* No status of its own inside this one: one region, said once. */}
        {gone && (
          <Alert tone="info" role="none">
            {t('editErrors.gone')}
          </Alert>
        )}
      </div>
      {tasks.length === 0 && <Alert tone="info">{t('edit.emptyHint')}</Alert>}
      {tasks.length > 0 && (
        <ul className="flex flex-col gap-3">
          {tasks.map((task) => (
            <Line
              key={task.id}
              worksiteId={worksiteId}
              task={task}
              parent={null}
              renaming={renaming}
              adding={adding}
              onRename={(id) => {
                setGone(false);
                setAdding(null);
                setRenaming(id);
              }}
              onAdd={(id) => {
                setGone(false);
                setRenaming(null);
                setAdding(id);
              }}
              onGone={sayGone}
              onDates={onDates}
              onDelete={(task) => {
                // A refusal of an earlier try is not this one's.
                setGone(false);
                remove.reset();
                setRemoving(task);
              }}
              onCompleted={onCompleted}
              onAfter={PLAN_LINKS_READY ? setAfter : undefined}
            />
          ))}
        </ul>
      )}
      {after && <LinkDialog worksiteId={worksiteId} task={after} tasks={tasks} links={plan.data?.links ?? []} onClose={() => setAfter(null)} />}
      {/* Keyed by what opened it: « add beside » a task in use focuses it again, each time. */}
      <AddLine key={adding === ROOT ? 'beside' : 'end'} worksiteId={worksiteId} parent={null} kind="phase" autoFocus={startEmpty || adding === ROOT} onCompleted={onCompleted} onGone={sayGone} />
      <ConfirmDialog
        open={removing !== null}
        title={t('edit.deleteTitle', { label: isolated(removing?.label ?? '') })}
        description={
          <>
            {/* Counted on the tree already read: the API says nothing more (#332). */}
            <span className="block">
              {below === 0
                ? t('edit.deleteLeaf', { label: isolated(removing?.label ?? '') })
                : t('edit.deleteTree', { label: isolated(removing?.label ?? ''), below, total: below + 1 })}
            </span>
            <span className="mt-2 block">{t('edit.deleteAlso')}</span>
            {removeError && removeError !== 'gone' && (
              <Alert tone="danger" className="mt-2">
                {t(`editErrors.${removeError}`, { label: '' })}
              </Alert>
            )}
          </>
        }
        confirmLabel={t('edit.deleteConfirm')}
        cancelLabel={t('cancel')}
        tone="danger"
        pending={remove.isPending}
        // Closed once done; refused, it stays open and says why.
        onConfirm={() =>
          removing &&
          remove.mutate(removing.id, {
            onSuccess: () => setRemoving(null),
            // Gone already, deleted meanwhile: the dialog closes, and the editor says so once the plan is read again.
            onError: (refused) =>
              afterRefusal(refused, plan.refetch, onCompleted, () => {
                setRemoving(null);
                sayGone();
              }),
          })
        }
        onCancel={() => setRemoving(null)}
      />
    </section>
  );
}
