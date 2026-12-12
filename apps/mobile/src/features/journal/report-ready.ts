import { ALL_READY } from '@/shared/flags/all-ready';

/**
 * The day's report, shared from the phone (docs/38). Its text leaves the
 * company: closed until its security review.
 */
export const DAY_REPORT_READY: boolean = ALL_READY || false;
