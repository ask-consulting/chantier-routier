import { ALL_READY } from '@/shared/config/readiness';
import { ApiError, PayBasis, PAYROLL_ERRORS, workerPayProblem, type IChangeWorkerPay, type IWorkerRate } from '@chantia/shared';

/**
 * Whether the worker file says how a worker is paid — by the hour, the day or
 * the month (docs/21, « Mode de paie »). Closed until the migration of the
 * #593 runs on the hosted base: the file then stays the hourly rate it was.
 */
export const WORKER_PAY_READY: boolean = ALL_READY || false;

/** How a worker is paid, as read: the way and the amount, in millimes. */
export interface CurrentPay {
  payBasis: PayBasis;
  rate: number;
}

/**
 * A worker's pay in what `GET /payroll/rates` gave: `undefined` when not read
 * or not there, `null` while still to be set. An API that does not say the way
 * yet gives the hourly rate only: by the hour, then.
 */
export function currentPayOf(rates: readonly IWorkerRate[] | undefined, workerId: string): CurrentPay | null | undefined {
  const line = rates?.find((candidate) => candidate.workerId === workerId);
  if (line === undefined) {
    return undefined;
  }
  if (line.payBasis !== undefined) {
    return line.payBasis === null || line.rate == null ? null : { payBasis: line.payBasis, rate: line.rate };
  }
  return line.hourlyRate === null ? null : { payBasis: PayBasis.HOUR, rate: line.hourlyRate };
}

/** The ways of paying, in the order the file offers them. */
export const PAY_BASES: readonly PayBasis[] = [PayBasis.HOUR, PayBasis.DAY, PayBasis.MONTH];

/**
 * The `pay` sent, or `undefined` when nothing changed: sent as it was read, it
 * would write a line of history nobody asked for. A creation gives no date nor
 * reason — it starts today; a change gives both, the reason trimmed.
 */
export function payBody(
  sent: { payBasis: PayBasis; rate: number; effectiveFrom: string; reason: string },
  current: CurrentPay | null | undefined,
  isEditing: boolean,
): IChangeWorkerPay | undefined {
  if (!isEditing) {
    return { payBasis: sent.payBasis, rate: sent.rate };
  }
  if (current && current.payBasis === sent.payBasis && current.rate === sent.rate) {
    return undefined;
  }
  const reason = sent.reason.trim();
  return { payBasis: sent.payBasis, rate: sent.rate, effectiveFrom: sent.effectiveFrom, ...(reason === '' ? {} : { reason }) };
}

/** Why a pay is refused, as a key under `workers.payErrors.*` — the screen's check and the API's, the same rule. */
export type PayProblemKey =
  | 'rateInvalid'
  | 'effectiveFromPast'
  | 'basisChangeFromToday'
  | 'reasonRequired'
  | 'reasonTooLong'
  | 'monthlyWorkerMode'
  | 'hourlyRateOnOther';

const KEYS: Record<string, PayProblemKey> = {
  [PAYROLL_ERRORS.rateInvalid]: 'rateInvalid',
  [PAYROLL_ERRORS.effectiveFromPast]: 'effectiveFromPast',
  [PAYROLL_ERRORS.basisChangeFromToday]: 'basisChangeFromToday',
  [PAYROLL_ERRORS.reasonRequired]: 'reasonRequired',
  [PAYROLL_ERRORS.reasonTooLong]: 'reasonTooLong',
  [PAYROLL_ERRORS.monthlyWorkerMode]: 'monthlyWorkerMode',
  [PAYROLL_ERRORS.hourlyRateOnMonthly]: 'hourlyRateOnOther',
  [PAYROLL_ERRORS.hourlyRateOnDaily]: 'hourlyRateOnOther',
};

/** What keeps the pay from being sent, before the API says it (`workerPayProblem`, shared). */
export function payProblem(pay: IChangeWorkerPay | undefined, current: CurrentPay | null | undefined, today: string): PayProblemKey | null {
  if (pay === undefined) {
    return null;
  }
  // As the API asks it: a file with no pay yet sets its first one, with no reason.
  const problem = workerPayProblem({ pay }, current ? { payBasis: current.payBasis } : null, today);
  return problem === null ? null : (KEYS[problem.code] ?? 'rateInvalid');
}

/** Why the API refused the pay, by its code — or `null` when the refusal is not about the pay. */
export function payFailure(error: unknown): PayProblemKey | null {
  if (!(error instanceof ApiError)) {
    return null;
  }
  for (const field of error.fields ?? []) {
    const key = KEYS[field.code];
    if (key !== undefined) {
      return key;
    }
  }
  return null;
}

/** A day `YYYY-MM-DD` as the reader writes dates — the day itself, whatever the browser's zone. */
export function payDayLabel(day: string, locale: string): string {
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-TN' : 'fr-TN', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
}
