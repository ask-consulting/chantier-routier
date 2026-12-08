import type { IPutWorksiteContract, IWorksiteContractAmounts } from '../interfaces/worksite-contract.interface';

/** A part of an amount, in millimes: `amount × numerator / denominator`, rounded half up — in a bigint, never a float. */
function share(amount: number, numerator: number, denominator: number): number {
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
 * VAT rule, until real tender files say otherwise. Null when a figure they
 * need is.
 */
export function worksiteContractAmountsOf(
  amountExclTax: number | null,
  rates: Rates,
): Pick<IWorksiteContractAmounts, 'amountExclTax' | 'vat' | 'amountInclTax' | 'performanceBond' | 'retention' | 'penaltyPerDay' | 'penaltyCap'> {
  const of = (permille: number | null) => (amountExclTax === null || permille === null ? null : share(amountExclTax, permille, 1000));
  const vat = of(rates.vatPermille);
  return {
    amountExclTax,
    vat,
    amountInclTax: vat === null ? null : amountExclTax! + vat,
    performanceBond: of(rates.performanceBondPermille),
    retention: of(rates.retentionPermille),
    penaltyPerDay: amountExclTax === null || rates.penaltyPerDayDivisor === null ? null : share(amountExclTax, 1, rates.penaltyPerDayDivisor),
    penaltyCap: of(rates.penaltyCapPermille),
  };
}

/**
 * The last day of the time to complete, `YYYY-MM-DD`: the order to start is
 * its first day, so 30 days from 2027-01-01 end on 2027-01-30 (provisional,
 * for the PO to confirm). Null without both.
 */
export function contractualEndDateOf(orderToStartDate: string | null, durationDays: number | null): string | null {
  if (orderToStartDate === null || durationDays === null) {
    return null;
  }
  const day = new Date(`${orderToStartDate}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + durationDays - 1);
  return day.toISOString().slice(0, 10);
}
