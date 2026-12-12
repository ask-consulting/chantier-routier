import { ExpenseType, type IExpenseEquipment } from '@chantia/shared';

/** The expenses that may name the machine they pay (docs/30 §11.4). */
export const paysMachine = (type: ExpenseType | ''): boolean => type === ExpenseType.FUEL || type === ExpenseType.REPAIR;

/** A machine in the picker, as the API writes it on an expense: « Niveleuse · NIV-2 ». */
export const machineName = ({ designation, fleetNumber }: IExpenseEquipment): string => (fleetNumber ? `${designation} · ${fleetNumber}` : designation);
