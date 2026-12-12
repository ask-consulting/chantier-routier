'use client';

import { useId } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { ISubcontract } from '@chantia/shared';
import type { Locale } from '@/shared/i18n/config';
import { formatAmount, formatDate } from '@/shared/lib/format';
import { pickerLabels } from '@/shared/lib/naming';
import { Button } from '@/shared/ui';
import type { usePayableContracts } from '../api/expense.queries';

/** Said by the person, never supposed: a payment no contract covers. */
export const OUTSIDE = 'outside';

/**
 * The contract a subcontracting payment settles (docs/35 §3.4). Never left
 * out in silence: linked to none, the payment counts in the cost on top of
 * what is certified — so one is chosen, or « outside any contract » is.
 */
export function ContractField({
  contracts,
  tasks,
  denied,
  value,
  onChange,
  disabled,
  failure,
  className,
}: {
  contracts: ReturnType<typeof usePayableContracts>;
  /** The worksite's lines: what a contract covers, by name. */
  tasks: readonly { id: string; label: string }[];
  /** No right to read them, nothing to choose from: said, and the expense goes unlinked. */
  denied: boolean;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  failure: 'contract' | 'subcontractId' | null;
  className: string;
}) {
  const t = useTranslations('expenseEntry');
  const locale = useLocale() as Locale;
  const field = useId();
  if (denied) {
    // Already sent on one, the right gone since: it goes again as it was, and nothing here says otherwise.
    return disabled ? null : <p className="text-sm text-fg-muted">{t('contractsDenied')}</p>;
  }
  const list: readonly ISubcontract[] = contracts.data ?? [];
  if (contracts.data && list.length === 0) {
    return <p className="text-sm text-fg-muted">{t('noContractYet')}</p>;
  }
  // Two alike — the same company, the same works: told apart by the amount, for whoever was sent it,
  // then by the planning's lines each covers and how far it is stated.
  const names = pickerLabels(list, (one) => `${one.label} · ${one.supplierName}`, (one) => {
    const lines = tasks.filter((task) => one.taskIds.includes(task.id)).map((task) => task.label);
    return [
      one.amount === undefined ? null : formatAmount(one.amount, locale),
      lines.length > 0 ? new Intl.ListFormat(locale, { type: 'unit', style: 'short' }).format(lines) : null,
      one.lastStatement ? t('contractStated', { percent: one.lastStatement.percent, date: formatDate(one.lastStatement.on, locale) }) : null,
    ]
      .filter(Boolean)
      .join(' · ');
  });
  // Still alike: choosing one is a guess, and the wrong one would be paid.
  const chosen = names[list.findIndex((one) => one.id === value)];
  const alike = chosen !== undefined && names.filter((name) => name === chosen).length > 1;
  const said = failure ? `errors.${failure}` : contracts.isError ? 'contractsError' : value === OUTSIDE ? 'outsideHint' : alike ? 'contractAlike' : 'contractHint';
  return (
    <div className="flex flex-col gap-1.5 text-sm font-medium">
      <label htmlFor={field}>{t('contract')}</label>
      <select
        id={field}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        // Checked on send, with its own message: not the browser's bubble.
        aria-required
        aria-invalid={failure ? true : undefined}
        aria-describedby={`${field}-said`}
        disabled={disabled}
        className={className}
      >
        <option value="" disabled>
          {t(contracts.isPending && !contracts.isError ? 'contractsLoading' : 'chooseContract')}
        </option>
        {list.map((contract, index) => (
          <option key={contract.id} value={contract.id}>
            {names[index]}
          </option>
        ))}
        <option value={OUTSIDE}>{t('outside')}</option>
      </select>
      <span id={`${field}-said`} className={`text-xs font-normal ${failure || contracts.isError ? 'text-danger' : alike ? 'text-signal-on-subtle' : 'text-fg-muted'}`}>
        {t(said)}
      </span>
      {contracts.isError && (
        <div>
          <Button variant="secondary" size="sm" loading={contracts.isFetching} onClick={() => void contracts.refetch()}>
            {t('teamRetry')}
          </Button>
        </div>
      )}
    </div>
  );
}
