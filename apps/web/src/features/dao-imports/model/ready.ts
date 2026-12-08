import { ALL_READY } from '@/shared/config/readiness';

/**
 * Whether « Lire un DAO » is offered (docs/29). Closed until the reading
 * itself is served (PR 3): before it, a draft sent would stay `reading` for
 * ever. The screen is built and tested, and the smoke build opens it.
 */
export const DAO_IMPORTS_READY: boolean = ALL_READY || false;
