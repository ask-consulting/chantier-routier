/**
 * Where an order line stands against what has arrived. A quantity is in the
 * line's own unit, to three decimals like every quantity here.
 */
export type ReceiptStatus = 'pending' | 'partial' | 'complete' | 'over';

export interface LineReceipt {
  ordered: number;
  delivered: number;
  /** What is still to come; zero once complete, never negative. */
  remaining: number;
  status: ReceiptStatus;
}

const round3 = (value: number): number => Math.round(value * 1000) / 1000;

/** One line: ordered against the sum of what its deliveries brought. */
export function lineReceipt(ordered: number, deliveredQuantities: readonly number[]): LineReceipt {
  const delivered = round3(deliveredQuantities.reduce((sum, quantity) => sum + quantity, 0));
  const remaining = Math.max(0, round3(ordered - delivered));
  const status: ReceiptStatus =
    delivered === 0 ? 'pending' : delivered < ordered ? 'partial' : delivered === round3(ordered) ? 'complete' : 'over';
  return { ordered, delivered, remaining, status };
}

/**
 * A whole order: pending until anything arrives, complete when every line is,
 * over as soon as one line got more than ordered — that is the one to look at.
 */
export function orderReceipt(lines: readonly LineReceipt[]): ReceiptStatus {
  if (lines.some((line) => line.status === 'over')) {
    return 'over';
  }
  if (lines.every((line) => line.status === 'complete')) {
    return 'complete';
  }
  return lines.every((line) => line.status === 'pending') ? 'pending' : 'partial';
}
