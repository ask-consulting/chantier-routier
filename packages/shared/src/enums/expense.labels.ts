import type { Locale } from './locale.enums';
import { ExpensePaidFrom, ExpenseType } from './expense.enums';

/** The kinds of expense, as people read them. */
export const EXPENSE_TYPE_LABELS: Record<ExpenseType, Record<Locale, string>> = {
  [ExpenseType.LABOR]: { fr: 'Main-d’œuvre', ar: 'اليد العاملة' },
  [ExpenseType.MATERIALS]: { fr: 'Matériaux', ar: 'المواد' },
  [ExpenseType.EQUIPMENT]: { fr: 'Matériel', ar: 'الماكينات' },
  [ExpenseType.SUBCONTRACTING]: { fr: 'Sous-traitance', ar: 'المناولة' },
  [ExpenseType.FUEL]: { fr: 'Carburant', ar: 'المحروقات' },
  [ExpenseType.RENTAL]: { fr: 'Location', ar: 'الكراء' },
  [ExpenseType.ADVANCE]: { fr: 'Avance', ar: 'تسبقة' },
  [ExpenseType.REPAIR]: { fr: 'Réparation', ar: 'التصليح' },
  [ExpenseType.OTHER]: { fr: 'Autre', ar: 'حاجة أخرى' },
};

/** Where the money came from. */
export const EXPENSE_PAID_FROM_LABELS: Record<ExpensePaidFrom, Record<Locale, string>> = {
  [ExpensePaidFrom.WORKSITE_CASH]: { fr: 'Caisse du chantier', ar: 'صندوق الحضيرة' },
  [ExpensePaidFrom.COMPANY]: { fr: 'L’entreprise', ar: 'الشركة' },
  [ExpensePaidFrom.OWN_POCKET]: { fr: 'De ma poche', ar: 'من جيبي' },
};
