import type { IPayrollLine } from '../interfaces/payroll.interface';
import { roundMinor } from '../money/money';

/*
 * The employer's cost of a line of pay (docs/34 §4): pure, the same for the
 * month's screen, its export and the worksite's cost. The rate is the
 * company's own, in basis points; `null` when it is not set — said so, never
 * read as 0.
 */

/**
 * What the charges are counted on: the salary — gross, lump sums and
 * regularization. Never the reimbursements (money the worker advanced), the
 * advances or the carry (a payment moved, no salary added). Negative when a
 * regularization takes back more than the month's gross.
 */
export function employerChargeBase(line: Pick<IPayrollLine, 'gross' | 'lumpSums' | 'regularization'>): number {
  return line.gross + line.lumpSums + line.regularization;
}

/** The charges on a base: `roundMinor`, the one rounding of all the pay; negative with a negative base, no floor. `null`: rate not set. */
export function employerCharges(base: number, rateBp: number | null): number | null {
  return rateBp === null ? null : roundMinor((base * rateBp) / 10_000);
}

/** A line's charges and cost (base + charges); both `null` when the rate is not set. */
export function employerCostOf(
  line: Pick<IPayrollLine, 'gross' | 'lumpSums' | 'regularization'>,
  rateBp: number | null,
): { charges: number | null; cost: number | null } {
  const base = employerChargeBase(line);
  const charges = employerCharges(base, rateBp);
  return { charges, cost: charges === null ? null : base + charges };
}
