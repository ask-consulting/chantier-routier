import { ALL_READY } from '@/shared/flags/all-ready';

/**
 * The dependencies of the planning, read on the phone (docs/33 §3.6): « +4 j »
 * and « après "Compactage" » on a line, a mark on the critical ones. Closed
 * until the API sends `links` and the actual dates (docs/33 §7): closed,
 * nothing of them is kept or shown. No editing of links on the phone.
 */
export const PLAN_LINKS_READY: boolean = ALL_READY || false;
