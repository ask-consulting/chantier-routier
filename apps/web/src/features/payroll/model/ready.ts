import { ALL_READY } from '@/shared/config/readiness';

/**
 * Whether a line of the month is validated by the accountant (docs/21,
 * « Mode de paie »): off until the back serves
 * `POST /payroll/:month/lines/:workerId/validate` and the month's lines carry
 * their `status`. Closed, the screen is the one before it.
 */
export const PAYROLL_VALIDATION_READY: boolean = ALL_READY || false;

/**
 * The accountant's export and the employer's cost (docs/34, step 3): off until
 * the back serves `GET /payroll/:month/export.csv`, `lastExport`, and
 * `employerChargeRateBp` in the settings. Closed, the screen is the one before.
 */
export const PAYROLL_EXPORT_READY: boolean = ALL_READY || false;
