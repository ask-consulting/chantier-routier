/** Between groups of three digits: a narrow no-break space — as `formatMoney`. */
const GROUP = '\u202f';

/**
 * A quantity for a screen, the same on the web and on the phone, written as
 * amounts are (decided by the PO for money, 2026-12-11): « 1 200 » and
 * « 12,5 » in French and in Arabic alike — a narrow no-break space between
 * thousands, a comma before the decimals, Latin digits, at most three
 * decimals and none written when there are none. Never `Intl`, whose Arabic
 * groups thousands with a dot: « 1.200 » read as one point two.
 */
export function formatQuantity(value: number, _locale: 'fr' | 'ar'): string {
  if (!Number.isFinite(value)) {
    throw new RangeError('formatQuantity: not a finite number');
  }
  // Thousandths, rounded once: 1.0005 → 1,001, never 1,000 then trimmed.
  const thousandths = Math.round(Math.abs(value) * 1000);
  const integer = String(Math.trunc(thousandths / 1000)).replace(/\B(?=(\d{3})+(?!\d))/g, GROUP);
  const fraction = String(thousandths % 1000).padStart(3, '0').replace(/0+$/, '');
  const sign = value < 0 && thousandths > 0 ? '-' : '';
  return `${sign}${integer}${fraction ? `,${fraction}` : ''}`;
}
