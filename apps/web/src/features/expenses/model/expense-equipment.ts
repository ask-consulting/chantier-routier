import { ExpenseType, type IExpense } from '@chantia/shared';

/** PROVISIONAL, until shared declares it (agreed with the back): what `…/expenses/equipment` answers — no price, no supplier. */
export interface IExpenseEquipment {
  id: string;
  designation: string;
  fleetNumber: string | null;
}

/** The expenses that may name the machine they pay (docs/30 §11.4). */
export const paysMachine = (type: ExpenseType | ''): boolean => type === ExpenseType.FUEL || type === ExpenseType.REPAIR;

/** A machine in a list: as the API writes it on an expense, « Niveleuse · NIV-2 ». */
export const machineName = ({ designation, fleetNumber }: IExpenseEquipment): string => (fleetNumber ? `${designation} · ${fleetNumber}` : designation);

/** PROVISIONAL, as above: the machine's name on an expense read, already composed by the API. */
export const equipmentLabelOf = (expense: IExpense & { equipmentLabel?: string | null }): string | null => expense.equipmentLabel ?? null;
