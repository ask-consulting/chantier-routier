import { DEFAULT_CURRENCY, toMinorUnits } from '@chantia/shared';

/**
 * An expense entered from the worksite: how much, what for, who paid.
 *
 * **No API yet** — see `features/feed/model/feed.ts`. The form validates and
 * says what it would have recorded; nothing is kept.
 */

export const EXPENSE_CATEGORIES = ['fuel', 'materials', 'rental', 'advance', 'repair', 'other'] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const PAID_FROM = ['worksiteCash', 'company', 'ownPocket'] as const;
export type PaidFrom = (typeof PAID_FROM)[number];

export interface ExpenseDraft {
  amount: string;
  category: ExpenseCategory | null;
  worksiteId: string | null;
}

export type ExpenseError = 'amount' | 'category' | 'worksite';

/**
 * « 350 », « 350,5 », « 1 250.750 » → millimes. `null` for anything that is not
 * a positive amount.
 *
 * A comma is the decimal separator people type here; a dot is accepted too,
 * and spaces (thousands) are ignored. More than three decimals is refused
 * rather than rounded: 0.0005 DT is not a sum anybody paid.
 */
export function parseAmount(input: string, currency: string = DEFAULT_CURRENCY): number | null {
  const normalised = input.replace(/[\s  ]/g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,3})?$/.test(normalised)) {
    return null;
  }
  const value = toMinorUnits(Number(normalised), currency);
  return value > 0 ? value : null;
}

/** The first thing missing, in the order the form asks for it. */
export function validateExpense(draft: ExpenseDraft): ExpenseError | null {
  if (parseAmount(draft.amount) === null) {
    return 'amount';
  }
  if (!draft.category) {
    return 'category';
  }
  if (!draft.worksiteId) {
    return 'worksite';
  }
  return null;
}

/** The same four worksites as the feed's demonstration. */
export const DEMO_EXPENSE_WORKSITES = [
  { id: 'rr117', name: 'Route RR 117' },
  { id: 'oliviers', name: 'Lotissement Les Oliviers' },
  { id: 'villa', name: 'Villa Ben Amor' },
] as const;
