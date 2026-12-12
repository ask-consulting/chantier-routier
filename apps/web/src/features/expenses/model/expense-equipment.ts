import { ExpenseType } from '@chantia/shared';

/** The expenses that may name the machine they pay (docs/30 §11.4). */
export const paysMachine = (type: ExpenseType | ''): boolean => type === ExpenseType.FUEL || type === ExpenseType.REPAIR;
