'use client';

import { useEffect, useRef, useState, type ComponentType, type FormEvent, type SVGProps } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Alert, Button, ButtonLink, Card } from '@/shared/ui';
import {
  BudgetIcon,
  DeliveryIcon,
  ExpenseIcon,
  MaterialIcon,
  MoreIcon,
  PhotoIcon,
  SuccessIcon,
  WorkerIcon,
} from '@/shared/lib/icons';
import { formatAmount } from '@/shared/lib/format';
import { cn } from '@/shared/lib/cn';
import type { Locale } from '@/shared/i18n/config';
import {
  DEMO_EXPENSE_WORKSITES,
  EXPENSE_CATEGORIES,
  PAID_FROM,
  parseAmount,
  validateExpense,
  type ExpenseCategory,
  type ExpenseError,
  type PaidFrom,
} from '../model/expense';

const ICONS: Record<ExpenseCategory, ComponentType<SVGProps<SVGSVGElement>>> = {
  fuel: BudgetIcon,
  materials: MaterialIcon,
  rental: DeliveryIcon,
  advance: WorkerIcon,
  repair: ExpenseIcon,
  other: MoreIcon,
};

/**
 * An expense in four taps: the amount, big, then what it was for, where, and
 * who paid. A photo of the receipt rather than a form to copy it into.
 */
export function NewExpensePage() {
  const t = useTranslations('expense');
  const locale = useLocale() as Locale;
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState<ExpenseCategory | null>(null);
  const [worksiteId, setWorksiteId] = useState<string | null>(DEMO_EXPENSE_WORKSITES[0].id);
  const [paidFrom, setPaidFrom] = useState<PaidFrom>('worksiteCash');
  const [receipt, setReceipt] = useState<string | null>(null);
  const [error, setError] = useState<ExpenseError | null>(null);
  const [saved, setSaved] = useState<number | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => () => {
    if (receipt) {
      URL.revokeObjectURL(receipt);
    }
  }, [receipt]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const problem = validateExpense({ amount, category, worksiteId });
    setError(problem);
    setSaved(problem === null ? parseAmount(amount) : null);
  };

  if (saved !== null && category) {
    return (
      <div className="mx-auto flex w-full max-w-xl flex-col gap-3">
        <Alert tone="success">
          <span className="flex items-center gap-2">
            <SuccessIcon className="size-4 shrink-0" aria-hidden />
            {t('saved', { amount: formatAmount(saved, locale, 3), category: t(`category.${category}`) })}
          </span>
        </Alert>
        <p className="text-sm text-fg-muted">{t('demoAfter')}</p>
        <div className="flex gap-2">
          <ButtonLink href="/" variant="primary">
            {t('backToFeed')}
          </ButtonLink>
          <Button
            onClick={() => {
              setSaved(null);
              setAmount('');
              setCategory(null);
            }}
          >
            {t('another')}
          </Button>
        </div>
      </div>
    );
  }

  const tile = (on: boolean) =>
    cn(
      'flex flex-col items-center justify-center gap-1 rounded-xl text-sm font-semibold transition-colors',
      on ? 'border-2 border-primary bg-primary-subtle text-primary-on-subtle' : 'border border-border bg-surface-raised hover:bg-surface-muted',
    );

  return (
    <form onSubmit={submit} noValidate className="mx-auto flex w-full max-w-xl flex-col gap-3">
      <h1 className="text-2xl font-semibold tracking-tight">{t('title')}</h1>
      <p className="text-xs text-fg-muted">{t('demoNotice')}</p>

      <Card className="flex flex-col items-center gap-1 px-4 py-5">
        <label htmlFor="expense-amount" className="text-sm text-fg-muted">
          {t('amount')}
        </label>
        <div className="flex items-baseline gap-2">
          <input
            id="expense-amount"
            inputMode="decimal"
            autoComplete="off"
            placeholder="0"
            value={amount}
            onChange={(event) => {
              setAmount(event.target.value);
              setError(null);
            }}
            aria-invalid={error === 'amount'}
            className="w-48 bg-transparent text-end text-4xl font-bold tabular-nums outline-none"
          />
          <span className="text-xl font-semibold text-fg-muted">DT</span>
        </div>
      </Card>

      <Card className="flex flex-col gap-3 p-4">
        <h2 className="font-semibold">{t('whatFor')}</h2>
        <div className="grid grid-cols-3 gap-2">
          {EXPENSE_CATEGORIES.map((key) => {
            const Icon = ICONS[key];
            return (
              <button
                key={key}
                type="button"
                aria-pressed={category === key}
                onClick={() => {
                  setCategory(key);
                  setError(null);
                }}
                className={cn(tile(category === key), 'h-20')}
              >
                <Icon className="size-5" aria-hidden />
                {t(`category.${key}`)}
              </button>
            );
          })}
        </div>
      </Card>

      <Card className="flex flex-col gap-4 p-4">
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-medium">{t('worksite')}</legend>
          <div className="flex flex-wrap gap-2">
            {DEMO_EXPENSE_WORKSITES.map((worksite) => (
              <button
                key={worksite.id}
                type="button"
                aria-pressed={worksiteId === worksite.id}
                onClick={() => setWorksiteId(worksite.id)}
                className={cn(
                  'h-9 rounded-full px-4 text-sm font-semibold',
                  worksiteId === worksite.id ? 'bg-primary text-fg-on-accent' : 'bg-surface-muted text-fg-muted',
                )}
              >
                {worksite.name}
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-medium">{t('paidFrom')}</legend>
          <div className="flex flex-wrap gap-2">
            {PAID_FROM.map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={paidFrom === key}
                onClick={() => setPaidFrom(key)}
                className={cn(
                  'h-9 rounded-full px-4 text-sm font-semibold',
                  paidFrom === key ? 'bg-primary text-fg-on-accent' : 'bg-surface-muted text-fg-muted',
                )}
              >
                {t(`paid.${key}`)}
              </button>
            ))}
          </div>
        </fieldset>

        <div className="flex items-center gap-3 border-t border-border pt-4">
          <div className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-xl bg-surface-muted text-fg-muted">
            {receipt ? (
              // eslint-disable-next-line @next/next/no-img-element -- a local blob, not an asset to optimise
              <img src={receipt} alt={t('receipt')} className="size-full object-cover" />
            ) : (
              <PhotoIcon className="size-6" aria-hidden />
            )}
          </div>
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="font-medium">{t('receipt')}</span>
            <span className="text-sm text-fg-muted">{receipt ? t('receiptTaken') : t('receiptHint')}</span>
          </div>
          <Button size="sm" onClick={() => fileInput.current?.click()}>
            {receipt ? t('retake') : t('take')}
          </Button>
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            capture="environment"
            className="sr-only"
            tabIndex={-1}
            aria-label={t('receipt')}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) {
                setReceipt(URL.createObjectURL(file));
              }
              event.target.value = '';
            }}
          />
        </div>
      </Card>

      {error && <Alert tone="danger">{t(`error.${error}`)}</Alert>}

      <Button type="submit" variant="primary" className="h-12 text-base">
        {t('submit')}
      </Button>
    </form>
  );
}
