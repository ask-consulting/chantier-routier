/**
 * Closing a month needs `POST /payroll/:month/close`, which the API serves
 * only from its step D (docs/21). Until then the button would answer 404 on
 * develop, which also carries the public demo: it is not shown.
 *
 * Retirée par la PR D du back, avec le test inverse (payroll.spec.tsx).
 */
export const PAYROLL_CLOSING_READY = false as boolean;
