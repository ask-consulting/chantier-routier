import { ALL_READY } from './readiness';

/**
 * Whether subcontracting shows (docs/35, step 3): the worksite's contracts,
 * their statements and amendments, and the contract a payment names. One
 * switch for the two features: a contract that could not be paid from here
 * would read « paid 0 », and its payments would count twice in the cost.
 */
export const SUBCONTRACTS_READY: boolean = ALL_READY || false;
