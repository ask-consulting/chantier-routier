/**
 * Whether an expense may name the machine it pays (docs/30 §12.4). Open: the
 * API serves `…/expenses/equipment` and takes `equipmentId` (#830). Closed,
 * nothing is shown, asked nor sent.
 */
export const EXPENSE_EQUIPMENT_READY: boolean = true;
