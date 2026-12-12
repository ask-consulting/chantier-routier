'use client';

import { useState, type FormEvent } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { COST_ERRORS, CostPost, Permission, spentShare, type CostPost as Post, type ITaskFinance } from '@chantia/shared';
import { Alert, Badge, Button, ConfirmDialog, Dialog, MoneyField, Skeleton, Table, TD, TH, THead, TRow } from '@/shared/ui';
import { usePermission } from '@/features/auth';
import { ApiError } from '@/shared/api/http-client';
import { formatAmount } from '@/shared/lib/format';
import { amountToType, typedAmount } from '@/shared/lib/currency';
import type { Locale } from '@/shared/i18n/config';
import { useSetTaskBudget, useTaskFinances } from '../api/cost.queries';
import { COST_POSTS_IN_ORDER, depthOf, isLowest, TASK_BUDGET_MAX } from '../model/budget-entry';

/**
 * Budget against actual, line by line of the plan (docs/20, screen 2): for one
 * with `budget:read` on the worksite — read here; a budget is entered on a
 * lowest line only, by one with `budget:manage` there. A task's materials show
 * their budget alone: their cost is the worksite's (question 4), so they stay
 * out of a task's budget, variance and forecast.
 */
export function TaskBudgets({ worksiteId }: { worksiteId: string }) {
  const reads = usePermission(Permission.BUDGET_READ, worksiteId);
  return reads ? <Lines worksiteId={worksiteId} /> : null;
}

function Lines({ worksiteId }: { worksiteId: string }) {
  const t = useTranslations('taskBudgets');
  const locale = useLocale() as Locale;
  const manages = usePermission(Permission.BUDGET_MANAGE, worksiteId);
  const lines = useTaskFinances(worksiteId);
  const [editing, setEditing] = useState<ITaskFinance | null>(null);
  const [refused, setRefused] = useState<'changed' | 'onParent' | 'removeFailed' | null>(null);
  const [removing, setRemoving] = useState<ITaskFinance | null>(null);
  const remove = useSetTaskBudget(worksiteId);
  const money = (value: number | null) => formatAmount(value, locale);

  if (lines.isPending) {
    return <Skeleton className="h-40" />;
  }
  if (lines.isError) {
    return <Alert tone="danger">{t('loadError')}</Alert>;
  }
  const rows = lines.data;
  return (
    <section className="flex flex-col gap-3">
      <h3 className="font-semibold">{t('title')}</h3>
      <p className="text-sm text-fg-muted">{t('materialsNote')}</p>
      {refused === 'removeFailed' ? (
        <Alert tone="danger">{t('removeFailed')}</Alert>
      ) : (
        refused && <Alert tone="info">{t(refused === 'changed' ? 'budgetChanged' : 'budgetOnParentRefused')}</Alert>
      )}
      <Table>
        <THead>
          <tr>
            <TH>{t('task')}</TH>
            <TH numeric>{t('progress')}</TH>
            <TH numeric>{t('costToDate')}</TH>
            <TH numeric>{t('budget')}</TH>
            <TH numeric>{t('variance')}</TH>
            <TH numeric>{t('forecast')}</TH>
            <TH />
          </tr>
        </THead>
        <tbody>
          {rows.map((line) => {
            const share = spentShare(line.costToDate, line.budget);
            return (
              <TRow key={line.taskId ?? 'unassigned'}>
                <TD>
                  <span style={{ paddingInlineStart: `${depthOf(rows, line) * 1.25}rem` }} className={line.taskId === null ? 'italic text-fg-muted' : undefined}>
                    {line.label ?? t('unassigned')}
                  </span>
                  {/* A budget entered before the line had children: kept, counted once — to spread over them. */}
                  {line.budgetOnParent && (
                    <div style={{ paddingInlineStart: `${depthOf(rows, line) * 1.25}rem` }}>
                      <Badge tone="signal">{t('budgetOnParent')}</Badge>
                    </div>
                  )}
                </TD>
                <TD className="text-end tabular-nums">{line.progress === null ? '' : `${line.progress} %`}</TD>
                <TD className="text-end tabular-nums">{money(line.costToDate)}</TD>
                <TD className="text-end tabular-nums">
                  {line.budget === null ? t('noBudget') : money(line.budget)}
                  {share !== null && <div className="text-xs text-fg-muted">{share} %</div>}
                </TD>
                <TD className="text-end tabular-nums">
                  {line.variance !== null && <Badge tone={line.variance < 0 ? 'danger' : 'success'}>{money(line.variance)}</Badge>}
                </TD>
                <TD className="text-end tabular-nums">{line.forecastCost === null ? '' : money(line.forecastCost)}</TD>
                <TD>
                  {manages && isLowest(rows, line) && (
                    <Button variant="ghost" size="sm" onClick={() => setEditing(line)}>
                      {t('edit', { task: line.label ?? '' })}
                    </Button>
                  )}
                  {/* Spread over its children, a parent's old budget is taken off — or it counts twice. */}
                  {manages && line.budgetOnParent && line.taskId !== null && (
                    <Button variant="ghost" size="sm" onClick={() => setRemoving(line)}>
                      {t('remove', { task: line.label ?? '' })}
                    </Button>
                  )}
                </TD>
              </TRow>
            );
          })}
        </tbody>
      </Table>
      {removing && (
        <ConfirmDialog
          open
          tone="danger"
          title={t('removeTitle', { task: removing.label ?? '' })}
          description={t('removeDescription')}
          confirmLabel={t('removeConfirm')}
          cancelLabel={t('cancel')}
          pending={remove.isPending}
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            if (removing.taskId === null) {
              return;
            }
            // Every post empty, at the version read: the only write a line with children takes.
            const none = Object.fromEntries(COST_POSTS_IN_ORDER.map((post) => [post, null])) as Record<CostPost, null>;
            remove.mutate(
              { taskId: removing.taskId, update: { posts: none, version: removing.version } },
              {
                onSuccess: () => {
                  setRemoving(null);
                  setRefused(null);
                },
                onError: (error) => {
                  const changed = error instanceof ApiError && (error.fields ?? []).some((field) => field.code === COST_ERRORS.budgetChanged);
                  setRemoving(null);
                  setRefused(changed ? 'changed' : 'removeFailed');
                },
              },
            );
          }}
        />
      )}
      {editing && (
        <BudgetDialog
          worksiteId={worksiteId}
          line={editing}
          onClose={(outcome) => {
            setEditing(null);
            setRefused(outcome === 'changed' || outcome === 'onParent' ? outcome : null);
          }}
        />
      )}
    </section>
  );
}

const postBudget = (line: ITaskFinance, post: Post) => line.posts.find((one) => one.post === post)?.budget ?? null;

function BudgetDialog({
  worksiteId,
  line,
  onClose,
}: {
  worksiteId: string;
  line: ITaskFinance;
  onClose: (outcome: 'saved' | 'changed' | 'onParent' | 'cancelled') => void;
}) {
  const t = useTranslations('taskBudgets');
  const posts = useTranslations('costDashboard.posts');
  const save = useSetTaskBudget(worksiteId);
  const [fields, setFields] = useState<Record<Post, string>>(
    () => Object.fromEntries(COST_POSTS_IN_ORDER.map((post) => [post, amountToType(postBudget(line, post))])) as Record<Post, string>,
  );
  const parsed = Object.fromEntries(COST_POSTS_IN_ORDER.map((post) => [post, typedAmount(fields[post])])) as Record<Post, number | null>;
  const tooLarge = (post: Post) => (parsed[post] ?? 0) > TASK_BUDGET_MAX;
  // Empty is no budget for that post; anything else has to be read, and within what the API takes.
  const wrong = COST_POSTS_IN_ORDER.filter((post) => tooLarge(post) || (parsed[post] === null && fields[post].trim() !== ''));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (wrong.length > 0 || line.taskId === null) {
      return;
    }
    save.mutate(
      { taskId: line.taskId, update: { posts: parsed, version: line.version } },
      {
        onSuccess: () => onClose('saved'),
        onError: (error) => {
          const codes = error instanceof ApiError ? (error.fields ?? []).map((field) => field.code) : [];
          // Changed by someone else since it was read: the lines are read again — start from them.
          if (codes.includes(COST_ERRORS.budgetChanged)) {
            onClose('changed');
          }
          // The line was given children since it was read: its budget is theirs now.
          if (codes.includes(COST_ERRORS.budgetOnParent)) {
            onClose('onParent');
          }
        },
      },
    );
  };

  return (
    <Dialog open size="md" title={t('dialogTitle', { task: line.label ?? '' })} closeLabel={t('cancel')} onClose={() => onClose('cancelled')} busy={save.isPending}>
      <form method="post" onSubmit={submit} className="flex flex-col gap-3">
        {save.isError && !(save.error instanceof ApiError && (save.error.fields ?? []).some((field) => field.code === COST_ERRORS.budgetChanged || field.code === COST_ERRORS.budgetOnParent)) && (
          <Alert tone="danger">{t('saveFailed')}</Alert>
        )}
        {COST_POSTS_IN_ORDER.map((post) => (
          <MoneyField
            key={post}
            label={posts(post)}
            live
            value={fields[post]}
            onValue={(typed) => setFields((current) => ({ ...current, [post]: typed }))}
            error={tooLarge(post) ? t('amountTooLarge') : undefined}
            hint={post === CostPost.MATERIALS ? t('materialsHint') : undefined}
          />
        ))}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => onClose('cancelled')}>
            {t('cancel')}
          </Button>
          <Button type="submit" variant="primary" loading={save.isPending} disabled={wrong.length > 0}>
            {t('save')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
