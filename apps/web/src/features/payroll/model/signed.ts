/**
 * A correction, owed either way: its sign always written, « + » or « − », and
 * kept with its figure in one left-to-right piece (U+2066 … U+2069), so that an
 * Arabic sentence never parts them.
 */
export const signed = (value: number, money: (value: number) => string) =>
  `\u2066${value < 0 ? '−' : '+'}\u00a0${money(Math.abs(value))}\u2069`;
