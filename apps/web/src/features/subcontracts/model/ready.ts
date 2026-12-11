import { ALL_READY } from '@/shared/config/readiness';

/**
 * Whether the worksite's subcontracting screen shows (docs/35, step 3):
 * contracts, statements of progress, amendments. Closed until the back's
 * routes (`/worksites/:id/subcontracts`, `/subcontracts/:id/…`) are served.
 */
export const SUBCONTRACTS_READY: boolean = ALL_READY || false;
