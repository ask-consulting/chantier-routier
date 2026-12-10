import { WORKSITE_CONTRACT_LIMITS as LIMITS, type IPutWorksiteContract, type IWorksiteContractAmounts } from '../interfaces/worksite-contract.interface';

/** A whole number within bounds: what a sheet stores, and all the calculation below takes. */
const within = (value: number | null, min: number, max: number): value is number => value !== null && Number.isSafeInteger(value) && value >= min && value <= max;

/**
 * A part of an amount, in millimes: `amount × numerator / denominator`,
 * rounded half up — in a bigint, never a float. The one rounding of every
 * amount worked out from a rate: the market sheet's, a schedule's totals.
 */
export function shareOf(amount: number, numerator: number, denominator: number): number {
  const scaled = BigInt(amount) * BigInt(numerator);
  const whole = BigInt(denominator);
  return Number((2n * scaled + whole) / (2n * whole));
}

type Rates = Pick<IPutWorksiteContract, 'vatPermille' | 'retentionPermille' | 'performanceBondPermille' | 'penaltyPerDayDivisor' | 'penaltyCapPermille'>;

/**
 * The amounts a sheet's figures give, in millimes (docs/28): the only place
 * they are rounded, the same on the API and the screen. The VAT is worked out
 * on the whole amount excluding tax and rounded to the millime, half up; the
 * amount including tax is their sum. The bond, the retention and the
 * penalties are worked out on the amount excluding tax — provisional, as the
 * VAT rule, until real tender files say otherwise.
 *
 * Null when a figure it needs is missing or out of `WORKSITE_CONTRACT_LIMITS`
 * (not whole, below its minimum, above its bound): a screen calls it while the
 * person types, and it never throws.
 */
export function worksiteContractAmountsOf(
  amountExclTax: number | null,
  rates: Rates,
): Pick<IWorksiteContractAmounts, 'amountExclTax' | 'vat' | 'amountInclTax' | 'performanceBond' | 'retention' | 'penaltyPerDay' | 'penaltyCap'> {
  const amount = within(amountExclTax, LIMITS.amountExclTaxMin, LIMITS.amountExclTax) ? amountExclTax : null;
  const of = (permille: number | null) => (amount !== null && within(permille, LIMITS.permilleMin, LIMITS.permille) ? shareOf(amount, permille, 1000) : null);
  const vat = of(rates.vatPermille);
  const divisor = rates.penaltyPerDayDivisor;
  return {
    amountExclTax: amount,
    vat,
    amountInclTax: amount === null || vat === null ? null : amount + vat,
    performanceBond: of(rates.performanceBondPermille),
    retention: of(rates.retentionPermille),
    penaltyPerDay: amount !== null && within(divisor, LIMITS.penaltyPerDayDivisorMin, LIMITS.penaltyPerDayDivisor) ? shareOf(amount, 1, divisor) : null,
    penaltyCap: of(rates.penaltyCapPermille),
  };
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * The last day of the time to complete, `YYYY-MM-DD`. The convention lives
 * here alone (provisional, for the PO to confirm): the order to start is the
 * first day, so 30 days from 2027-01-01 end on 2027-01-30. Null without both,
 * or when either is not a real date or a duration within bounds.
 */
export function contractualEndDateOf(orderToStartDate: string | null, durationDays: number | null): string | null {
  const parts = orderToStartDate === null ? null : DATE.exec(orderToStartDate);
  if (parts === null || !within(durationDays, LIMITS.durationDaysMin, LIMITS.durationDays)) {
    return null;
  }
  const day = new Date(Date.UTC(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3])));
  // « 2027-02-30 » would roll over to March: not a date.
  if (day.toISOString().slice(0, 10) !== orderToStartDate) {
    return null;
  }
  day.setUTCDate(day.getUTCDate() + durationDays - 1);
  return day.toISOString().slice(0, 10);
}

/**
 * Whole days from `today` to the market's last day, both `YYYY-MM-DD` on the
 * site's calendar (docs/28): 0 on the last day, below 0 once past it; null
 * when either is not a day. The web's and the phone's « J-12 ».
 */
export function daysUntil(end: string, today: string): number | null {
  const a = DATE.exec(end);
  const b = DATE.exec(today);
  if (a === null || b === null) {
    return null;
  }
  const utc = (parts: RegExpExecArray) => Date.UTC(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]));
  return Math.round((utc(a) - utc(b)) / 86_400_000);
}

/**
 * Calendar days from the market's last day to a forecast end, both
 * `YYYY-MM-DD` (docs/28): above 0 when the work is forecast to end after it.
 * Null when it ends in time — on the last day included — or either is unknown.
 */
export function daysPastContractualEnd(contractualEnd: string | null, forecastEnd: string | null): number | null {
  if (contractualEnd === null || forecastEnd === null) {
    return null;
  }
  const days = daysUntil(forecastEnd, contractualEnd);
  return days !== null && days > 0 ? days : null;
}

/**
 * The late penalties expected for `daysLate` days, in millimes (docs/28): an
 * estimate at the current pace, never what is due. Each day costs 1/divisor
 * of the market's amount including tax, the total capped at `capPermille` of
 * that same amount — the base is provisional, until real tender files say
 * otherwise. Rounded once, half up, by `shareOf`: never day by day.
 *
 * Null when the days, the amount or the divisor is missing or out of bounds;
 * without a cap, nothing caps it.
 */
export function expectedLatePenaltyOf(
  daysLate: number | null,
  amountInclTax: number | null,
  penaltyPerDayDivisor: number | null,
  penaltyCapPermille: number | null,
): { amount: number; capped: boolean } | null {
  if (
    !within(daysLate, 1, Number.MAX_SAFE_INTEGER) ||
    !within(amountInclTax, LIMITS.amountExclTaxMin, Number.MAX_SAFE_INTEGER) ||
    !within(penaltyPerDayDivisor, LIMITS.penaltyPerDayDivisorMin, LIMITS.penaltyPerDayDivisor)
  ) {
    return null;
  }
  const amount = shareOf(amountInclTax, daysLate, penaltyPerDayDivisor);
  const cap = within(penaltyCapPermille, LIMITS.permilleMin, LIMITS.permille) ? shareOf(amountInclTax, penaltyCapPermille, 1000) : null;
  return cap !== null && amount >= cap ? { amount: cap, capped: true } : { amount, capped: false };
}
