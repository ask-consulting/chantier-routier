/** Control characters but tab and line feed, and the marks that turn text around. */
// eslint-disable-next-line no-control-regex -- the control characters are what it takes out.
const DROPPED = /[\u0001-\u0008\u000b-\u001f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/**
 * A document's text as the reading process gave it, cleaned before anything
 * uses it — a PDF's pages as a Word document's parts: null when a NUL is in
 * it, a file read wrong.
 */
export function cleanedTexts(texts: readonly string[]): string[] | null {
  return texts.some((text) => text.includes('\u0000')) ? null : texts.map((text) => text.replace(DROPPED, ''));
}
