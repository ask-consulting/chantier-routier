/** What a number typed by a person says, counted in its last decimal: « 12,5 » with three decimals is 12500. */
export type TypedDecimal =
  | { kind: 'empty' }
  /** Not a number, or more decimals than are kept. */
  | { kind: 'unread' }
  /** Past what is counted exactly. */
  | { kind: 'tooLarge' }
  | { kind: 'number'; value: number }
  /** « 10.000 »: ten, or ten thousand. The person says which, the smaller first. */
  | { kind: 'unclear'; readings: readonly [number, number] };

/** What a number copied from a screen brings along: the isolates and marks `formatMoney` writes. */
const MARKS = /[\u2066-\u2069\u200e\u200f\u061c]/g;
/** Spaces between thousands — plain, no-break, thin, narrow no-break — and the Arabic thousands mark. */
const SPACE = '[ \\u00a0\\u2009\\u202f\\u066c]';
const SPACES = new RegExp(SPACE, 'g');

/** Arabic and Persian digits, the Arabic decimal mark and the Arabic comma, as their Latin ones. */
const latin = (text: string): string =>
  text
    .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[\u066b\u060c]/g, ',');

/**
 * A number as typed in Tunisia, read once for every screen of the web and of
 * the phone, with at most `digits` decimals:
 *
 * - spaces group thousands, and the Arabic mark U+066C: « 10 000,500 »;
 * - a comma is the decimal, and the Arabic mark U+066B: « 12,500 » is 12.5;
 * - a point is either. Three digits after it can be read both ways — « 10.000 »
 *   — and that is never guessed: `unclear`. Where one reading only is possible
 *   (« 12.5 », « 1250.500 », « 0.500 », « 1.250.000 »), it is that one.
 *
 * Counted on the digits, never through a float, and no `Intl`: the same on
 * every phone. `signed`: a minus in front. Bounds — above 0, a maximum — are
 * each screen's.
 */
export function readTypedDecimal(input: string, digits: number, { signed = false }: { signed?: boolean } = {}): TypedDecimal {
  const text = latin(input.replace(MARKS, '')).trim();
  if (text === '') {
    return { kind: 'empty' };
  }
  const [, sign = '', said = ''] = /^([-\u2212]?)(.*)$/s.exec(text) ?? [];
  if (sign !== '' && !signed) {
    return { kind: 'unread' };
  }
  const decimals = (mark: string) => (digits === 0 ? '()' : `(?:${mark}(\\d{1,${digits}}))?`);
  const byDecimal = new RegExp(`^(\\d+|\\d{1,3}(?:${SPACE}\\d{3})+)${decimals('[.,]')}$`).exec(said);
  // A group of thousands never starts with a 0: « 0.500 » is half a dinar.
  const byPoints = new RegExp(`^([1-9]\\d{0,2}(?:\\.\\d{3})+)${decimals(',')}$`).exec(said);
  const readings = [byDecimal, byPoints].flatMap((match) => {
    if (!match) {
      return [];
    }
    const whole = match[1]!.replace(SPACES, '').replace(/\./g, '');
    const size = Number(whole) * 10 ** digits + Number((match[2] ?? '').padEnd(digits, '0'));
    return [sign === '' || size === 0 ? size : -size];
  });
  if (readings.length === 0) {
    return { kind: 'unread' };
  }
  if (!readings.every(Number.isSafeInteger)) {
    return { kind: 'tooLarge' };
  }
  const [first, second] = readings as [number, number?];
  return second === undefined ? { kind: 'number', value: first } : { kind: 'unclear', readings: [first, second] };
}
