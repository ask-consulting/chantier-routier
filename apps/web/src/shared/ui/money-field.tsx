'use client';

import { useRef } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { moneyAsTyped, moneyInWords, readTypedMoney } from '@chantia/shared';
import type { Locale } from '@/shared/i18n/config';
import { getCurrency } from '@/shared/lib/currency';
import { Button } from './button';
import { Field, type FieldProps } from './field';

export interface MoneyFieldProps extends Omit<FieldProps, 'value' | 'onChange' | 'type' | 'inputMode' | 'dir'> {
  value: string;
  onValue: (typed: string) => void;
  /** Takes a minus: a month's pay, below 0 when the advances pass what was earned. */
  signed?: boolean;
}

/**
 * An amount, typed: what was understood is said in words under it — « 10
 * dinars », never « 10,000 DT », which some read as ten thousand. « 10.000 »
 * is not guessed: the person presses one of the two, which writes it in the
 * field without a doubt left. Until then `typedAmount` gives nothing to send.
 */
export function MoneyField({ value, onValue, signed, hint, error, ...field }: MoneyFieldProps) {
  const t = useTranslations('common.money');
  const locale = useLocale() as Locale;
  const box = useRef<HTMLDivElement>(null);
  const currency = getCurrency();
  const read = readTypedMoney(value, { signed, currency });
  const words = (minor: number) => moneyInWords(minor, locale, currency);

  return (
    <div ref={box} className="flex flex-col gap-1.5">
      {/* Left to right in Arabic too: « 10 000 » typed with a plain space would be shown « 000 10 ». */}
      <Field
        {...field}
        dir="ltr"
        className="rtl:text-right"
        inputMode="decimal"
        autoComplete="off"
        value={value}
        onChange={(event) => onValue(event.target.value)}
        error={read.kind === 'unclear' && error ? t('choose') : error}
        hint={read.kind === 'amount' ? t('understood', { amount: words(read.minor) }) : hint}
      />
      {read.kind === 'unclear' && (
        <div role="group" aria-label={t('which')} className="flex flex-col gap-1.5">
          <p role="status" className="text-xs text-fg">
            {t('which')}
          </p>
          <div className="flex flex-wrap gap-2">
            {read.readings.map((minor) => (
              <Button
                key={minor}
                size="sm"
                disabled={field.disabled}
                onClick={() => {
                  onValue(moneyAsTyped(minor, currency));
                  // The button goes with the question: the keyboard goes back to the field.
                  box.current?.querySelector('input')?.focus();
                }}
              >
                {words(minor)}
              </Button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
