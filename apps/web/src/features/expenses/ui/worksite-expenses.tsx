'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import {
  EXPENSE_PAID_FROM_LABELS,
  EXPENSE_REASON_MAX,
  EXPENSE_TYPE_LABELS,
  Permission,
  saysSomething,
  totalOfExpenses,
  type IExpense,
} from '@chantia/shared';
import { Alert, Badge, Button, Card, CardBody, Dialog, EmptyState, Skeleton, Table, TD, TH, THead, TRow } from '@/shared/ui';
import { formatAmount, formatDate } from '@/shared/lib/format';
import { useSignedLink } from '@/shared/lib/use-signed-link';
import type { Locale } from '@/shared/i18n/config';
import { ApiError } from '@/shared/api/http-client';
import { usePermission } from '@/features/auth';
import { fetchReceipt } from '../api/expense.api';
import { useCancelExpense, useExpenses } from '../api/expense.queries';
import { equipmentLabelOf } from '../model/expense-equipment';
import { byLatest } from '../model/expense-list';

/**
 * A worksite's expenses, the latest first, with what they add up to. One
 * entered by mistake is cancelled with its reason — never edited, never
 * deleted: it stays in the list, struck through, and counts for nothing.
 */
export function WorksiteExpenses({ worksiteId, mine = false }: { worksiteId: string; /** Only the caller's own: for one who records without reading the rest. */ mine?: boolean }) {
  const t = useTranslations('worksiteExpenses');
  const locale = useLocale() as Locale;
  const expenses = useExpenses(worksiteId, mine);
  const canManage = usePermission(Permission.EXPENSE_MANAGE, worksiteId);
  const [cancelling, setCancelling] = useState<IExpense | null>(null);

  if (expenses.isPending) {
    return <Skeleton className="h-24" />;
  }
  if (expenses.isError) {
    return <Alert tone="danger">{t('loadError')}</Alert>;
  }
  if (expenses.data.length === 0) {
    return <EmptyState title={t(mine ? 'emptyMineTitle' : 'emptyTitle')} description={t('emptyDescription')} />;
  }

  const list = byLatest(expenses.data);
  const rows: RowsProps = { list, canManage, onCancel: setCancelling };
  return (
    <div className="flex flex-col gap-section">
      <p className="text-sm text-fg-muted">
        {t('total')} <span className="font-semibold text-fg tabular-nums">{formatAmount(totalOfExpenses(list), locale)}</span>
      </p>
      <div className="xl:hidden">
        <ExpenseCards {...rows} />
      </div>
      <div className="hidden xl:block">
        <ExpenseTable {...rows} />
      </div>
      {cancelling && <CancelDialog worksiteId={worksiteId} expense={cancelling} onClose={() => setCancelling(null)} />}
    </div>
  );
}

interface RowsProps {
  list: readonly IExpense[];
  canManage: boolean;
  onCancel: (expense: IExpense) => void;
}

const amountClasses = (expense: IExpense) => `tabular-nums ${expense.cancelledAt !== null ? 'line-through text-fg-muted' : ''}`;

/** From `xl`: below, beside the side menu, the last column would be off the screen. */
function ExpenseTable({ list, canManage, onCancel }: RowsProps) {
  const t = useTranslations('worksiteExpenses');
  const locale = useLocale() as Locale;
  return (
    <Table>
      <THead>
        <tr>
          <TH>{t('spentOn')}</TH>
          <TH>{t('type')}</TH>
          <TH>{t('label')}</TH>
          <TH>{t('paidFrom')}</TH>
          <TH className="text-end">{t('amount')}</TH>
          <TH />
        </tr>
      </THead>
      <tbody>
        {list.map((expense) => (
          <TRow key={expense.id}>
            <TD className="whitespace-nowrap">{formatDate(expense.spentOn, locale)}</TD>
            <TD>{EXPENSE_TYPE_LABELS[expense.type][locale]}</TD>
            <TD>
              <ExpenseDetails expense={expense} />
            </TD>
            <TD>{EXPENSE_PAID_FROM_LABELS[expense.paidFrom][locale]}</TD>
            <TD className={`text-end ${amountClasses(expense)}`}>{formatAmount(expense.amount, locale)}</TD>
            <TD className="text-end">
              <ExpenseActions expense={expense} canManage={canManage} onCancel={onCancel} />
            </TD>
          </TRow>
        ))}
      </tbody>
    </Table>
  );
}

/** On a phone or a tablet, upright or not: what it is and how much first, the receipt within reach — nothing to scroll sideways for. */
function ExpenseCards({ list, canManage, onCancel }: RowsProps) {
  const t = useTranslations('worksiteExpenses');
  const locale = useLocale() as Locale;
  return (
    <ul className="flex flex-col gap-3">
      {list.map((expense) => (
        <li key={expense.id}>
          <Card>
            <CardBody className="flex flex-col gap-2">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 break-words">
                  <ExpenseDetails expense={expense} />
                </div>
                <span className={`shrink-0 font-semibold ${amountClasses(expense)}`}>{formatAmount(expense.amount, locale)}</span>
              </div>
              <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg-muted">
                <CardFact label={t('spentOn')} value={formatDate(expense.spentOn, locale)} />
                <CardFact label={t('type')} value={EXPENSE_TYPE_LABELS[expense.type][locale]} />
                <CardFact label={t('paidFrom')} value={EXPENSE_PAID_FROM_LABELS[expense.paidFrom][locale]} />
              </dl>
              <ExpenseActions expense={expense} canManage={canManage} onCancel={onCancel} />
            </CardBody>
          </Card>
        </li>
      ))}
    </ul>
  );
}

function CardFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-1">
      <dt className="sr-only">{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function ExpenseDetails({ expense }: { expense: IExpense }) {
  const t = useTranslations('worksiteExpenses');
  const cancelled = expense.cancelledAt !== null;
  const machine = equipmentLabelOf(expense);
  return (
    <div className="flex flex-col">
      <span className={cancelled ? 'line-through text-fg-muted' : undefined}>{expense.label ?? '—'}</span>
      {expense.supplier && <span className="text-xs text-fg-muted">{expense.supplier}</span>}
      {/* An advance's worker: whose pay it comes off. Those from before name none. */}
      {expense.workerName && <span className="text-xs font-medium">{t('workerOf', { name: expense.workerName })}</span>}
      {machine && (
        <span className="text-xs font-medium">
          <bdi>{machine}</bdi>
        </span>
      )}
      <span className="text-xs text-fg-muted">
        {expense.taskLabel ?? t('generalCosts')}
        {expense.recordedByLabel && ` · ${t('recordedBy', { name: expense.recordedByLabel })}`}
      </span>
      {cancelled && (
        <span className="text-xs text-fg-muted">
          <Badge tone="neutral">{t('cancelled')}</Badge>{' '}
          {expense.cancelledByLabel ? t('cancelledBy', { name: expense.cancelledByLabel, reason: expense.cancelReason ?? '' }) : expense.cancelReason}
        </span>
      )}
    </div>
  );
}

function ExpenseActions({ expense, canManage, onCancel }: { expense: IExpense } & Omit<RowsProps, 'list'>) {
  const t = useTranslations('worksiteExpenses');
  const locale = useLocale() as Locale;
  const cancellable = canManage && expense.cancelledAt === null;
  if (!expense.hasReceipt && !cancellable) {
    return null;
  }
  return (
    // One below the other on a card that is too narrow; always side by side in the table, whose column would shrink to one.
    <div className="flex flex-wrap justify-end gap-2 xl:flex-nowrap">
      {expense.hasReceipt && <ReceiptLink id={expense.id} />}
      {cancellable && (
        <Button variant="ghost" size="sm" onClick={() => onCancel(expense)} aria-label={t('cancelNamed', { label: expense.label ?? EXPENSE_TYPE_LABELS[expense.type][locale] })}>
          {t('cancel')}
        </Button>
      )}
    </div>
  );
}

/**
 * The receipt: its link asked for on the click, then offered — opened by the
 * person's own click, so no popup blocker stands in the way.
 */
function ReceiptLink({ id }: { id: string }) {
  const t = useTranslations('worksiteExpenses');
  const { url, failed, pending, ask, opened } = useSignedLink(() => fetchReceipt(id));
  if (failed === 'gone') {
    return <span className="text-sm text-fg-muted">{t('receiptGone')}</span>;
  }
  if (url) {
    return (
      <a href={url} target="_blank" rel="noopener noreferrer" onClick={opened} className="text-sm font-medium text-primary underline">
        {t('openReceipt')}
      </a>
    );
  }
  return (
    <Button variant="secondary" size="sm" loading={pending} onClick={() => void ask()}>
      {failed === 'retry' ? t('receiptFailed') : t('receipt')}
    </Button>
  );
}

/** A reason, always: it is what the list will say of the expense from now on. */
function CancelDialog({ worksiteId, expense, onClose }: { worksiteId: string; expense: IExpense; onClose: () => void }) {
  const t = useTranslations('worksiteExpenses');
  const locale = useLocale() as Locale;
  const cancel = useCancelExpense(worksiteId);
  const [reason, setReason] = useState('');
  const code = cancel.error instanceof ApiError ? cancel.error.fields?.[0]?.code : undefined;
  const failure = code === 'expenses.errors.alreadyCancelled' ? t('alreadyCancelled') : t('cancelFailed');

  return (
    <Dialog
      open
      size="md"
      title={t('cancelTitle')}
      closeLabel={t('keep')}
      onClose={onClose}
      busy={cancel.isPending}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={cancel.isPending}>
            {t('keep')}
          </Button>
          <Button
            variant="primary"
            loading={cancel.isPending}
            // The API's own rule: a letter or a digit that shows — never only spaces or marks.
            disabled={!saysSomething(reason)}
            onClick={() => cancel.mutate({ id: expense.id, reason: reason.trim() }, { onSuccess: onClose })}
          >
            {t('confirmCancel')}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-sm text-fg-muted">
          {t('cancelDescription', {
            amount: formatAmount(expense.amount, locale),
            date: formatDate(expense.spentOn, locale),
          })}
        </p>
        {cancel.isError && <Alert tone="danger">{failure}</Alert>}
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          {t('reason')}
          <textarea
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={3}
            maxLength={EXPENSE_REASON_MAX}
            required
            className="rounded-control border border-border-strong bg-surface-raised px-3 py-2 font-normal"
          />
        </label>
      </div>
    </Dialog>
  );
}
