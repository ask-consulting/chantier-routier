import { ALL_READY } from '@/shared/flags/all-ready';

/**
 * Whether a « Sous-traitance » expense names the contract it pays (docs/35
 * §5). Closed as on the web (`SUBCONTRACTS_READY`): nothing is asked, shown
 * nor sent. Turned on with it.
 */
export const SUBCONTRACTS_READY: boolean = ALL_READY || false;
