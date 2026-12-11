/**
 * « 1 234,567 DT » / « -10,000 د.ت » as a screen shows it, spelled here by
 * hand — never by `formatMoney`, or a test would only check the function
 * against itself: an isolate around the whole, the signed number left to
 * right inside, a narrow no-break space between thousands, a no-break space
 * before the sign. The spaces as typed in a test may be any.
 */
export function dt(shown: string): string {
  const parts = /^(-?\d{1,3}(?:\s\d{3})*,\d{3})\s(DT|د\.ت)$/u.exec(shown);
  if (!parts) {
    throw new Error(`dt: « ${shown} » is not an amount with its millimes and its sign`);
  }
  return `\u2068\u2066${parts[1]!.replace(/\s/g, '\u202f')}\u2069\u00a0${parts[2]!}\u2069`;
}
