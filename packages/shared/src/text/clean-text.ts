/**
 * The marks that turn text around on screen: U+061C, U+200E-200F,
 * U+202A-202E, U+2066-2069. Pieces of a character class, written out — never
 * hidden — so that the API's `PlainText` refuses, and `cleanImportedText`
 * takes out, the same set.
 */
export const TEXT_DIRECTION_MARKS = String.raw`\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069`;
/** The line and paragraph separators, U+2028-2029: a line break by another name. */
export const LINE_SEPARATORS = String.raw`\u2028\u2029`;

const BREAKS = new RegExp(String.raw`[\t\n\r` + LINE_SEPARATORS + ']+', 'gu');
/** What PlainText refuses on one line, once the breaks are spaces: the same marks, from one place. */
const HIDDEN = new RegExp(String.raw`[\p{Cc}` + TEXT_DIRECTION_MARKS + ']', 'gu');
const SPACES = / {2,}/g;

/**
 * A text read from a file the person did not type here — a spreadsheet's
 * cell, a tender read by the AI — made to follow the rule of every text shown
 * to others (`PlainText`), without refusing the file for what such a file
 * commonly holds (#184).
 *
 * - Line breaks (Alt+Entrée), tabs and the line or paragraph separators
 *   become a space; spaces in a row become one; both ends are trimmed.
 * - The other control characters are removed.
 * - The marks that turn text around are removed, not refused: an Arabic
 *   label pasted into a spreadsheet often carries U+200F or U+061C, and an
 *   import of real files must not fail on them.
 *
 * `cleaned` says whether a break or a mark was taken out — not spaces
 * alone: the import reports how many cells were.
 */
export function cleanImportedText(raw: string): { text: string; cleaned: boolean } {
  const unbroken = raw.replace(BREAKS, ' ').replace(HIDDEN, '');
  return { text: unbroken.replace(SPACES, ' ').trim(), cleaned: unbroken !== raw };
}
