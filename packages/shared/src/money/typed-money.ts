import { readTypedDecimal } from '../numbers/typed-decimal';
import { currencyDigits, DEFAULT_CURRENCY, formatMoney } from './money';

/** What an amount typed by a person says, in the currency's smallest unit — as `readTypedDecimal` tells it. */
export type TypedMoney =
  | { kind: 'empty' }
  | { kind: 'unread' }
  | { kind: 'tooLarge' }
  | { kind: 'amount'; minor: number }
  /** « 10.000 »: ten dinars, or ten thousand. The person says which, the smaller first. */
  | { kind: 'unclear'; readings: readonly [number, number] };

/** An amount as typed, by the rules of every number typed (`readTypedDecimal`), with the currency's decimals. */
export function readTypedMoney(input: string, { signed, currency = DEFAULT_CURRENCY }: { signed?: boolean; currency?: string } = {}): TypedMoney {
  const read = readTypedDecimal(input, currencyDigits(currency), { signed });
  return read.kind === 'number' ? { kind: 'amount', minor: read.value } : read;
}

/** U+202F, never a plain space: in an Arabic sentence, « 10 000 » with one is shown « 000 10 ». */
const grouped = (whole: number): string => String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, '\u202f');

/** `minor` in whole units and what is left, its sign apart. */
function partsOf(minor: number, currency: string): { whole: number; rest: string } {
  // As `formatMoney`: a fraction or NaN is a bug upstream, never shown.
  if (!Number.isSafeInteger(minor)) {
    throw new RangeError('money: not a safe integer of the smallest unit');
  }
  const digits = currencyDigits(currency);
  const size = Math.abs(minor);
  const unit = 10 ** digits;
  return { whole: Math.trunc(size / unit), rest: size % unit === 0 ? '' : String(size % unit).padStart(digits, '0') };
}

/**
 * An amount as a field shows it: « 10 000 », « 12,5 ». Always a comma, so it
 * reads back as itself: « 12.125 » put in a field would be asked about.
 */
export function moneyAsTyped(minor: number, currency: string = DEFAULT_CURRENCY): string {
  const { whole, rest } = partsOf(minor, currency);
  return `${minor < 0 ? '-' : ''}${grouped(whole)}${rest === '' ? '' : `,${rest.replace(/0+$/, '')}`}`;
}

/**
 * An amount said back in words, for whoever just typed it: « 12 dinars 500
 * millimes », « 12 \u062f\u064a\u0646\u0627\u0631 \u0648500 \u0645\u0644\u064a\u0645 ». « 10,000 DT » reads as ten thousand to
 * some; « 10 dinars » does not. A currency with no words here is written by
 * `formatMoney`. Isolated, as it is.
 */
export function moneyInWords(minor: number, locale: 'fr' | 'ar', currency: string = DEFAULT_CURRENCY): string {
  if (currency !== 'TND') {
    return formatMoney(minor, locale, currency);
  }
  const { whole, rest } = partsOf(minor, currency);
  const millimes = Number(rest);
  const fr = (count: number, word: string) => `${grouped(count)}\u00a0${word}${count > 1 ? 's' : ''}`;
  // After a figure, the word stays singular, as on a till receipt.
  const dinars = locale === 'fr' ? fr(whole, 'dinar') : `${grouped(whole)}\u00a0\u062f\u064a\u0646\u0627\u0631`;
  const left = locale === 'fr' ? fr(millimes, 'millime') : `${millimes}\u00a0\u0645\u0644\u064a\u0645`;
  const said = millimes === 0 ? dinars : whole === 0 ? left : locale === 'fr' ? `${dinars} ${left}` : `${dinars} \u0648${left}`;
  const minus = minor < 0 ? (locale === 'fr' ? 'moins ' : '\u0646\u0627\u0642\u0635 ') : '';
  return `\u2068${minus}${said}\u2069`;
}
