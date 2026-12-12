export { SUBCONTRACTS_READY } from '@/shared/config/subcontracts-ready';

/**
 * Whether an expense may name the machine it pays (docs/30 §12.4): the API
 * serves `…/expenses/equipment` and takes `equipmentId` since #830. Kept as a
 * switch for one version, then it goes.
 */
export const EXPENSE_EQUIPMENT_READY = true as boolean;
