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
import { Alert, Badge, Button, Dialog, EmptyState, Skeleton, Table, TD, TH, THead, TRow } from '@/shared/ui';
import { formatAmount, formatDate } from '@/shared/lib/format';
import type { Locale } from '@/shared/i18n/config';
import { ApiError } from '@/shared/api/http-client';
import { usePermission } from '@/features/auth';
import { fetchReceipt } from '../api/expense.api';
import { useCancelExpense, useExpenses } from '../api/expense.queries';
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
  return (
    <div className="flex flex-col gap-section">
      <p className="text-sm text-fg-muted">
        {t('total')} <span className="font-semibold text-fg tabular-nums">{formatAmount(totalOfExpenses(list), locale, 3)}</span>
      </p>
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
          {list.map((expense) => {
            const cancelled = expense.cancelledAt !== null;
            return (
              <TRow key={expense.id}>
                <TD className="whitespace-nowrap">{formatDate(expense.spentOn, locale)}</TD>
                <TD>{EXPENSE_TYPE_LABELS[expense.type][locale]}</TD>
                <TD>
                  <div className="flex flex-col">
                    <span className={cancelled ? 'line-through text-fg-muted' : undefined}>{expense.label ?? '—'}</span>
                    {expense.supplier && <span className="text-xs text-fg-muted">{expense.supplier}</span>}
                    {/* An advance's worker: whose pay it comes off. Those from before name none. */}
                    {expense.workerName && <span className="text-xs font-medium">{t('workerOf', { name: expense.workerName })}</span>}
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
                </TD>
                <TD>{EXPENSE_PAID_FROM_LABELS[expense.paidFrom][locale]}</TD>
                <TD className={`text-end tabular-nums ${cancelled ? 'line-through text-fg-muted' : ''}`}>
                  {formatAmount(expense.amount, locale, 3)}
                </TD>
                <TD className="text-end">
                  <div className="flex justify-end gap-2">
                    {expense.hasReceipt && <ReceiptLink id={expense.id} />}
                    {canManage && !cancelled && (
                      <Button variant="ghost" size="sm" onClick={() => setCancelling(expense)} aria-label={t('cancelNamed', { label: expense.label ?? EXPENSE_TYPE_LABELS[expense.type][locale] })}>
                        {t('cancel')}
                      </Button>
                    )}
                  </div>
                </TD>
              </TRow>
            );
          })}
        </tbody>
      </Table>
      {cancelling && <CancelDialog worksiteId={worksiteId} expense={cancelling} onClose={() => setCancelling(null)} />}
    </div>
  );
}

/**
 * The receipt, through a link the API signs for a few minutes: asked for on
 * the click, then offered as a link — opened by the person's own click, so no
 * popup blocker stands in the way.
 */
function ReceiptLink({ id }: { id: string }) {
  const t = useTranslations('worksiteExpenses');
  const [link, setLink] = useState<string | null>(null);
  const [failed, setFailed] = useState<'gone' | 'retry' | null>(null);
  const [pending, setPending] = useState(false);

  if (failed === 'gone') {
    // The API's one 404: no receipt to read, whatever the reason.
    return <span className="text-sm text-fg-muted">{t('receiptGone')}</span>;
  }

  if (link) {
    return (
      <a href={link} target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-primary underline">
        {t('openReceipt')}
      </a>
    );
  }
  return (
    <Button
      variant="ghost"
      size="sm"
      loading={pending}
      onClick={async () => {
        setPending(true);
        setFailed(null);
        try {
          setLink((await fetchReceipt(id)).url);
        } catch (error) {
          setFailed(error instanceof ApiError && error.status === 404 ? 'gone' : 'retry');
        } finally {
          setPending(false);
        }
      }}
    >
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
            amount: formatAmount(expense.amount, locale, 3),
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
