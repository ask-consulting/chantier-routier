import { ALL_READY } from '@/shared/flags/all-ready';

/**
 * Whether an expense may name the machine it pays (docs/30 §12.4), the web's
 * own flag. Closed until the API serves `…/expenses/equipment` and takes
 * `equipmentId`: it refuses a field it does not know. Closed, nothing is
 * shown, asked nor sent.
 */
export const EXPENSE_EQUIPMENT_READY: boolean = ALL_READY || false;
