import { ALL_READY } from '@/shared/config/readiness';

/**
 * Whether a line of the month is validated by the accountant (docs/21,
 * « Mode de paie »): off until the back serves
 * `POST /payroll/:month/lines/:workerId/validate` and the month's lines carry
 * their `status`. Closed, the screen is the one before it.
 */
export const PAYROLL_VALIDATION_READY: boolean = ALL_READY || false;
