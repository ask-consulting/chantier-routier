import { EMPLOYER_CHARGE_RATE_MAX_BP, isEmployerChargeRate, isMonth } from '@chantia/shared';

/**
 * The employer charge rate as typed (docs/34 §4.2): a percent with at most two
 * decimals, a comma or a point — « 25,75 » is 2575 basis points. Empty: not
 * set (`null`). Never a default, never a suggestion: the field starts empty.
 */
export function readChargeRate(input: string): number | null | 'notARate' | 'tooLarge' {
  const text = input.trim();
  if (text === '') {
    return null;
  }
  const match = /^(\d{1,3})(?:[.,](\d{1,2}))?$/.exec(text);
  if (!match) {
    return 'notARate';
  }
  const [, whole = '', decimals = ''] = match;
  const bp = Number(whole) * 100 + Number(decimals.padEnd(2, '0'));
  return isEmployerChargeRate(bp) ? bp : 'tooLarge';
}

/** Basis points as the field shows them: « 25,75 », « 25,5 », « 25 »; empty when not set. */
export function chargeRateField(bp: number | null | undefined): string {
  if (bp === null || bp === undefined) {
    return '';
  }
  const whole = Math.floor(bp / 100);
  const rest = bp % 100;
  return rest === 0 ? String(whole) : `${whole},${String(rest).padStart(2, '0').replace(/0$/, '')}`;
}

/** The highest rate, as the field says it: « 100 ». */
export const CHARGE_RATE_MAX_PERCENT = EMPLOYER_CHARGE_RATE_MAX_BP / 100;

/**
 * The file's name, made here, never read from the answer: `paie-2026-11.csv`
 * (docs/34 §6.2). A month that is not one (`isMonth`) names nothing: it throws
 * — the screen only ever asks a month read from its address and checked.
 */
export function exportFileName(month: string): string {
  if (!isMonth(month)) {
    throw new RangeError('exportFileName: a month is YYYY-MM');
  }
  return `paie-${month}.csv`;
}

/** The rate as read on the screen: « 25,75 % », in the page's language. Never called with `null`: that is « non réglé ». */
export const formatChargeRate = (bp: number, locale: string) => new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(bp / 10_000);
