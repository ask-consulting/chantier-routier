import { parseAmount } from '@/shared/lib/format';

/** An expense entered from the worksite. No API yet: the form says what it would record. */

export const CATEGORIES = [
  { key: 'fuel', label: 'Carburant' },
  { key: 'materials', label: 'Matières' },
  { key: 'rental', label: 'Location' },
  { key: 'advance', label: 'Avance ouvrier' },
  { key: 'repair', label: 'Réparation' },
  { key: 'other', label: 'Autre' },
] as const;
export type Category = (typeof CATEGORIES)[number]['key'];

export const PAID_FROM = [
  { key: 'worksiteCash', label: 'Caisse du chantier' },
  { key: 'company', label: 'Compte de la société' },
  { key: 'ownPocket', label: 'De ma poche' },
] as const;
export type PaidFrom = (typeof PAID_FROM)[number]['key'];

export interface ExpenseDraft {
  amount: string;
  category: Category | null;
  worksiteId: string | null;
}

export type ExpenseError = 'amount' | 'category' | 'worksite';

export const EXPENSE_ERRORS: Record<ExpenseError, string> = {
  amount: 'Indiquez un montant valide, par exemple 350 ou 350,500.',
  category: 'Choisissez à quoi correspond la dépense.',
  worksite: 'Choisissez le chantier.',
};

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

export function categoryLabel(key: Category): string {
  return CATEGORIES.find((category) => category.key === key)!.label;
}
