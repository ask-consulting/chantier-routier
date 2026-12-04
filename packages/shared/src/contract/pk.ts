/**
 * Points kilométriques: « 1+200 » is 1 200 m from the origin of the road or
 * the network. Stored in whole metres; written the way the site writes it.
 */

/** The farthest a PK goes: 10 000 km is beyond any road. */
export const PK_MAX_METRES = 10_000_000;

/** « 1+200 », « 12 + 050 », « 0+5 » → metres; `null` for anything else. */
export function parsePk(input: string): number | null {
  const match = /^\s*(\d{1,4})\s*\+\s*(\d{1,3})\s*$/.exec(input);
  if (!match) {
    return null;
  }
  const metres = Number(match[1]) * 1000 + Number(match[2]);
  return metres <= PK_MAX_METRES ? metres : null;
}

/** 1200 → « 1+200 », 5 → « 0+005 ». */
export function formatPk(metres: number): string {
  return `${Math.floor(metres / 1000)}+${String(metres % 1000).padStart(3, '0')}`;
}
