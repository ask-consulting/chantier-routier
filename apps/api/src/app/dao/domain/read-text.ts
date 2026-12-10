/** Control characters but tab and line feed (C0, DEL, C1), the marks that turn text around or hide in it (soft hyphen and invisible operators among them), the tag characters. */
// eslint-disable-next-line no-control-regex -- the control characters are what it takes out.
const DROPPED = /[\u0001-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u180e\u061c\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff\ufff9-\ufffb\u{e0000}-\u{e007f}]/gu;

/** A surrogate left alone, which a well-formed string never holds and the database refuses: said as U+FFFD, as `toWellFormed` would. */
const LONE = /[\u{d800}-\u{dfff}]/gu;

/**
 * A document's text as the reading process gave it, cleaned before anything
 * uses it — a PDF's pages as a Word document's parts: null when a NUL is in
 * it, a file read wrong.
 */
export function cleanedTexts(texts: readonly string[]): string[] | null {
  return texts.some((text) => text.includes('\u0000')) ? null : texts.map((text) => text.replace(DROPPED, '').replace(LONE, '\ufffd'));
}
