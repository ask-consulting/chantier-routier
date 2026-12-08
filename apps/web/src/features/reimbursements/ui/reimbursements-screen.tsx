'use client';

import { useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { Permission, type IReimbursement } from '@chantia/shared';
import { ApiError } from '@/shared/api/http-client';
import { Alert, Badge, Button, EmptyState, Skeleton, Table, TD, TH, THead, TRow } from '@/shared/ui';
import { usePermission } from '@/features/auth';
import { formatAmount, formatDate } from '@/shared/lib/format';
import type { Locale } from '@/shared/i18n/config';
import { useBalance, useBalances } from '../api/reimbursements.queries';
import { isolate, REIMBURSE_VIA_PAYROLL_READY } from '../model/reimbursements';
import { CancelDialog } from './cancel-dialog';
import { RecordDialog } from './record-dialog';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Below zero: an expense cancelled after it was paid back — said with its sign, nothing done about it. */
function Owed({ value }: { value: number }) {
  const locale = useLocale() as Locale;
  const t = useTranslations('reimbursements');
  return value < 0 ? (
    <span className="text-danger" title={t('overpaidHint')}>
      {`\u2066−\u00a0${formatAmount(-value, locale, 3)}\u2069`}
    </span>
  ) : (
    <span>{formatAmount(value, locale, 3)}</span>
  );
}

function Balances({ onPerson }: { onPerson: (userId: string) => void }) {
  const t = useTranslations('reimbursements');
  const locale = useLocale() as Locale;
  const balances = useBalances();
  if (balances.isPending) {
    return <Skeleton className="h-40" />;
  }
  if (balances.isError) {
    return <Alert tone="danger">{t('loadError')}</Alert>;
  }
  const { balances: people, unattributed } = balances.data;
  return (
    <div className="flex flex-col gap-3">
      {unattributed > 0 && <Alert tone="info">{t('unattributed', { amount: formatAmount(unattributed, locale, 3) })}</Alert>}
      {people.length === 0 ? (
        <EmptyState title={t('emptyTitle')} description={t('emptyDescription')} />
      ) : (
        <Table>
          <THead>
            <tr>
              <TH>{t('person')}</TH>
              <TH className="text-end">{t('advanced')}</TH>
              <TH className="text-end">{t('reimbursed')}</TH>
              <TH className="text-end">{t('owed')}</TH>
              <TH>{t('since')}</TH>
            </tr>
          </THead>
          <tbody>
            {people.map((person) => (
              <TRow key={person.userId}>
                <TD>
                  <Button size="sm" variant="ghost" onClick={() => onPerson(person.userId)}>
                    {person.name}
                  </Button>
                </TD>
                <TD className="text-end tabular-nums">{formatAmount(person.ownPocketTotal, locale, 3)}</TD>
                <TD className="text-end tabular-nums">{formatAmount(person.reimbursedTotal, locale, 3)}</TD>
                <TD className="text-end font-semibold tabular-nums">
                  <Owed value={person.owed} />
                </TD>
                <TD>{person.since ? formatDate(person.since, locale) : '—'}</TD>
              </TRow>
            ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}

function History({ reimbursements, canManage, onCancel }: { reimbursements: IReimbursement[]; canManage: boolean; onCancel: (one: IReimbursement) => void }) {
  const t = useTranslations('reimbursements');
  const locale = useLocale() as Locale;
  if (reimbursements.length === 0) {
    return <p className="text-sm text-fg-muted">{t('noHistory')}</p>;
  }
  return (
    <ul className="flex flex-col gap-2">
      {reimbursements.map((one) => (
        <li key={one.id} className="flex flex-wrap items-center gap-2 text-sm">
          <span className={one.cancelledAt ? 'text-fg-muted line-through' : undefined}>
            {t(one.via === 'payroll' ? 'paidPayroll' : 'paidHand', {
              date: formatDate(one.paidOn, locale),
              amount: formatAmount(one.amount, locale, 3),
              by: isolate(one.byLabel),
            })}
          </span>
          {one.cancelledAt ? (
            <Badge tone="neutral">
              {t('cancelledBy', { name: isolate(one.cancelledByLabel ?? ''), date: formatDate(one.cancelledAt, locale), reason: isolate(one.cancelReason ?? '') })}
            </Badge>
          ) : (
            canManage && (
              <Button size="sm" variant="ghost" onClick={() => onCancel(one)}>
                {t('cancelOne')}
              </Button>
            )
          )}
        </li>
      ))}
    </ul>
  );
}

function Person({ userId, onBack }: { userId: string; onBack: () => void }) {
  const t = useTranslations('reimbursements');
  const locale = useLocale() as Locale;
  // Paying back and cancelling: payroll:manage, on top of the reading (docs/21, step E).
  const canManage = usePermission(Permission.PAYROLL_MANAGE);
  const detail = useBalance(userId);
  const [recording, setRecording] = useState(false);
  const [cancelling, setCancelling] = useState<IReimbursement | null>(null);
  const back = (
    <div>
      <Button size="sm" onClick={onBack}>
        {t('back')}
      </Button>
    </div>
  );
  if (detail.isPending) {
    return <Skeleton className="h-40" />;
  }
  if (detail.isError) {
    return (
      <div className="flex flex-col gap-3">
        {back}
        {/* One answer for never owed, unknown or of another company: nothing to pay back here. */}
        {detail.error instanceof ApiError && detail.error.status === 404 ? (
          <Alert tone="info">{t('personGone')}</Alert>
        ) : (
          <Alert tone="danger">{t('loadError')}</Alert>
        )}
      </div>
    );
  }
  const person = detail.data;
  return (
    <div className="flex flex-col gap-4">
      {back}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg font-semibold">{person.name}</h3>
        {canManage && person.owed > 0 && (
          <Button variant="primary" onClick={() => setRecording(true)}>
            {t('record')}
          </Button>
        )}
      </div>
      <p>
        {t('owedLine')} <Owed value={person.owed} />
        {person.since && <span className="text-fg-muted"> — {t('owedSince', { date: formatDate(person.since, locale) })}</span>}
      </p>
      {REIMBURSE_VIA_PAYROLL_READY && !person.workerId && <p className="text-sm text-fg-muted">{t('notAWorkerHint')}</p>}
      <section className="flex flex-col gap-2" aria-labelledby="own-pocket">
        <h4 id="own-pocket" className="font-semibold">
          {t('expenses')}
        </h4>
        {person.expenses.length === 0 ? (
          <p className="text-sm text-fg-muted">{t('noExpenses')}</p>
        ) : (
          <Table>
            <THead>
              <tr>
                <TH>{t('spentOn')}</TH>
                <TH>{t('worksite')}</TH>
                <TH>{t('label')}</TH>
                <TH className="text-end">{t('amount')}</TH>
              </tr>
            </THead>
            <tbody>
              {person.expenses.map((expense) => (
                <TRow key={expense.id}>
                  <TD>{formatDate(expense.spentOn, locale)}</TD>
                  <TD>{expense.worksiteName ?? '—'}</TD>
                  <TD>{expense.label ?? '—'}</TD>
                  <TD className="text-end tabular-nums">{formatAmount(expense.amount, locale, 3)}</TD>
                </TRow>
              ))}
            </tbody>
          </Table>
        )}
      </section>
      <section className="flex flex-col gap-2" aria-labelledby="paid-back">
        <h4 id="paid-back" className="font-semibold">
          {t('history')}
        </h4>
        <History reimbursements={person.reimbursements} canManage={canManage} onCancel={setCancelling} />
      </section>
      {recording && <RecordDialog person={person} onClose={() => setRecording(false)} />}
      {cancelling && <CancelDialog reimbursement={cancelling} onClose={() => setCancelling(null)} />}
    </div>
  );
}

/**
 * « À rembourser » (docs/21 §3, step E): what the company owes those who paid
 * from their own pocket, company-wide, under `payroll:read`; a person's detail
 * in `?person=<id>`, so that the browser's back goes back to the list.
 */
export function ReimbursementsScreen() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const asked = params.get('person');
  // Only an id names a person: anything else opens the list, never an error from the API.
  const person = asked && UUID.test(asked) ? asked : null;
  return person ? (
    <Person userId={person} onBack={() => router.push(pathname)} />
  ) : (
    <Balances onPerson={(userId) => router.push(`${pathname}?${new URLSearchParams({ person: userId }).toString()}`)} />
  );
}
