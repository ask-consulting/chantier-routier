import type { IContractTotals } from '../interfaces/contract-import.interface';
import { lineValue } from './contract-rules';
import { shareOf } from './worksite-contract-rules';

/**
 * A schedule's totals (docs/28, B2), the same on the API, the screen and the
 * check of what is read from a tender file: each line's value rounded to the
 * millime (`lineValue`), the amount excluding tax their sum, the VAT worked
 * out on that whole amount and rounded half up (`shareOf`), the amount
 * including tax their sum — provisional, until real tender files say
 * otherwise. Null where a figure is missing: no VAT rate, a line without a
 * price, or a sum past what adds up exactly.
 */
export function contractTotals(lines: readonly { contractQuantity: number; unitPrice?: number | null }[], vatPermille: number | null): IContractTotals {
  let sum = 0n;
  for (const line of lines) {
    if (line.unitPrice === undefined || line.unitPrice === null) {
      return { exclTax: null, vat: null, inclTax: null };
    }
    sum += BigInt(lineValue(line.contractQuantity, line.unitPrice));
  }
  if (sum > BigInt(Number.MAX_SAFE_INTEGER)) {
    return { exclTax: null, vat: null, inclTax: null };
  }
  const exclTax = Number(sum);
  const vat = vatPermille === null || !Number.isSafeInteger(vatPermille) || vatPermille < 0 || vatPermille > 1000 ? null : shareOf(exclTax, vatPermille, 1000);
  const inclTax = vat === null || exclTax + vat > Number.MAX_SAFE_INTEGER ? null : exclTax + vat;
  return { exclTax, vat: inclTax === null ? null : vat, inclTax };
}

/**
 * The units a schedule writes, in French and Arabic (docs/28, B2): one off
 * this list is kept as written, with a warning. Compared by `unitKey`. The
 * web's own unit labels are all here (t, m³, m², m, kg, L, sac, u), so that
 * none it proposes is ever warned about.
 */
export const CONTRACT_UNITS = [
  'm', 'ml', 'm2', 'm3', 'km', 'kg', 't', 'l', 'u', 'sac', 'ens', 'ff', 'forfait', 'h', 'j', 'mois', 'nb', 'pce', 'unite',
  'كيس',
  'م', 'مط', 'م2', 'م3', 'كم', 'كغ', 'طن', 'ل', 'وحدة', 'عدد', 'جملي', 'جملة', 'ساعة', 'يوم', 'شهر',
] as const;

/**
 * A unit as compared: lower case, no accents, « ² » as « 2 », Arabic-Indic
 * digits as 0–9, dots and spaces out — « M² », « m2 », « m 2 », « م٢ » and
 * « م2 » alike.
 */
export function unitKey(unit: string): string {
  return unit
    .replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (digit) => String(digit.charCodeAt(0) % 16))
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/²/g, '2')
    .replace(/³/g, '3')
    .toLowerCase()
    .replace(/[\s.·\-_/]/g, '');
}

const KNOWN = new Set<string>(CONTRACT_UNITS.map(unitKey));

/** Whether a unit is one a schedule writes. */
export function isKnownUnit(unit: string): boolean {
  return KNOWN.has(unitKey(unit));
}
