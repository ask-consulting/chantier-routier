import { roundMinor } from '../money/money';

/** A line's amount: rounded once, here, and stored — never recomputed later. */
export function purchaseLineTotal(quantity: number, unitPrice: number): number {
  return roundMinor(quantity * unitPrice);
}

/** An order's amount: the sum of its stored line totals, so it adds up on paper. */
export function purchaseOrderTotal(lines: readonly { lineTotal: number }[]): number {
  return lines.reduce((sum, line) => sum + line.lineTotal, 0);
}

/** « BC-2026-0007 »: the year it was issued in, and its rank in that year. */
export function purchaseOrderReference(year: number, number: number): string {
  return `BC-${year}-${String(number).padStart(4, '0')}`;
}
