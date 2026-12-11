import { ALL_READY } from '@/shared/flags/all-ready';

/**
 * The safety report on the phone (docs/36 §4). Closed until the API serves
 * `POST /worksites/:id/hse-events` — and, in production, until the legal
 * opinion on health data (docs/36 §8): the « + » keeps « Bientôt » meanwhile.
 */
export const HSE_READY: boolean = ALL_READY || false;
