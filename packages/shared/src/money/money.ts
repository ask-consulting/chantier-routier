/**
 * Money is a whole number of the currency's smallest unit — millimes for the
 * dinar, cents for the euro — everywhere except on a screen. Sums are then
 * exact, on the server and on the offline mobile app alike.
 *
 * **What an amount means depends on its currency:** 1000 is one dinar but ten
 * euros. An organization's currency therefore never changes once it has data.
 *
 * Only amounts follow this. Hours and quantities stay decimal, and a product
 * of the two is rounded once, on the line's total (`roundMinor`).
 */
export const DEFAULT_CURRENCY = 'TND';

const FRACTION_DIGITS: Readonly<Record<string, number>> = {
  TND: 3,
  EUR: 2,
  USD: 2,
  GBP: 2,
  MAD: 2,
  DZD: 2,
  LYD: 3,
};

/** How many decimals the currency has. Two when it is not listed. */
export function currencyDigits(currency: string): number {
  return FRACTION_DIGITS[currency] ?? 2;
}

/** A whole number of the smallest unit — the one rounding money ever gets. */
export function roundMinor(amount: number): number {
  return Math.round(amount);
}

/**
 * From what a person types to what is stored: 6.5 dinars is 6500. Through the
 * decimal notation, because `1.005 * 1000` is 1004.9999999999999 in binary.
 */
export function toMinorUnits(amount: number, currency: string): number {
  return Math.round(Number(`${amount}e${currencyDigits(currency)}`));
}

/** From what is stored to what a person reads: 6500 is 6.5 dinars. */
export function fromMinorUnits(amount: number, currency: string): number {
  return Number(`${amount}e-${currencyDigits(currency)}`);
}

/** What a screen writes after an amount, per language: the dinar as Tunisians write it, any other by its ISO code. */
const CURRENCY_SIGNS: Readonly<Record<string, Readonly<Record<'fr' | 'ar', string>>>> = {
  TND: { fr: 'DT', ar: '\u062f.\u062a' },
};

/** First-strong isolate … pop: the amount keeps its place in a sentence of either direction. */
const FSI = '\u2068';
/** Left-to-right isolate: the signed number reads left to right even in an Arabic sentence. */
const LRI = '\u2066';
const PDI = '\u2069';
/** Between groups of three digits: a narrow no-break space. */
const GROUP = '\u202f';
/** Between the number and its currency: a no-break space. */
const BEFORE_SIGN = '\u00a0';

/**
 * An amount for a screen, the same on the web and on the phone
 * (PROVISIONAL — tech lead 2026-12-11, until the PO's opinion):
 * « 1 234,567 DT » in French, « 1 234,567 د.ت » in Arabic — a narrow
 * no-break space between thousands, a comma before the decimals, the
 * currency's decimals **always** written (millimes for the dinar), Latin
 * digits in both languages. No `Intl` with a currency: the same output
 * everywhere, whatever ICU the runtime carries.
 *
 * The whole is wrapped in an isolate (U+2068 … U+2069), the signed number
 * inside in a left-to-right one (U+2066 … U+2069): a minus sign never
 * drifts to the far side of a number in an Arabic sentence.
 *
 * `minor` is a whole count of the currency's smallest unit, as stored.
 */
export function formatMoney(minor: number, locale: 'fr' | 'ar', currency: string = DEFAULT_CURRENCY): string {
  // Money is a count of the smallest unit: a fraction, NaN or a value past 2^53 is a bug upstream, never shown.
  if (!Number.isSafeInteger(minor)) {
    throw new RangeError('formatMoney: not a safe integer of the smallest unit');
  }
  const digits = currencyDigits(currency);
  const unit = 10 ** digits;
  const whole = Math.abs(minor);
  const integer = String(Math.trunc(whole / unit)).replace(/\B(?=(\d{3})+(?!\d))/g, GROUP);
  const fraction = digits > 0 ? `,${String(whole % unit).padStart(digits, '0')}` : '';
  const sign = CURRENCY_SIGNS[currency]?.[locale] ?? currency;
  return `${FSI}${LRI}${minor < 0 ? '-' : ''}${integer}${fraction}${PDI}${BEFORE_SIGN}${sign}${PDI}`;
}
