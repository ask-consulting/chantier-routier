import { LINE_SEPARATORS, TEXT_DIRECTION_MARKS } from './plain-text';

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
const BREAKS = new RegExp(String.raw`[\t\n\r` + LINE_SEPARATORS + ']+', 'gu');
/** What PlainText refuses on one line, once the breaks are spaces: the same marks, from one place. */
const HIDDEN = new RegExp(String.raw`[\p{Cc}` + TEXT_DIRECTION_MARKS + ']', 'gu');
const SPACES = / {2,}/g;

export function cleanImportedText(raw: string): { text: string; cleaned: boolean } {
  const unbroken = raw.replace(BREAKS, ' ').replace(HIDDEN, '');
  return { text: unbroken.replace(SPACES, ' ').trim(), cleaned: unbroken !== raw };
}
