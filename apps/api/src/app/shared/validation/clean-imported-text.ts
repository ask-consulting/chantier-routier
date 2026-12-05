/**
 * A text read from a file the person did not type here — a spreadsheet's
 * cell — made to follow the rule of every text shown to others
 * (`PlainText`), without refusing the file for what a spreadsheet commonly
 * holds (#184).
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
const BREAKS = /[\t\n\r\u2028\u2029]+/gu;
const HIDDEN = /[\p{Cc}\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;
const SPACES = / {2,}/g;

export function cleanImportedText(raw: string): { text: string; cleaned: boolean } {
  const unbroken = raw.replace(BREAKS, ' ').replace(HIDDEN, '');
  return { text: unbroken.replace(SPACES, ' ').trim(), cleaned: unbroken !== raw };
}
