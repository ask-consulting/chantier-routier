/**
 * How long a plain text is, in the unit its bounds count (`PlainText({ max })`
 * of the API, `MaxLength` of class-validator): characters as they show — a
 * surrogate pair is one, and so is a character with its emoji or text
 * presentation selector (U+FE0F, U+FE0E). One unit for the screens and the API.
 */
export function plainTextLength(text: string): number {
  const presentations = text.match(/[^\uFE0F\uFE0E][\uFE0F\uFE0E]/g) ?? [];
  const pairs = text.match(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g) ?? [];
  return text.length - presentations.length - pairs.length;
}

/**
 * The text cut to `max` in that unit, never inside a character — a pair stays
 * whole, a selector stays with its character — and its end trimmed: what a
 * screen proposes from a longer text (a worksite's name from a contract's label).
 */
export function fitPlainText(text: string, max: number): string {
  let kept = '';
  for (const char of Array.from(text)) {
    // A selector adds nothing to the count: it stays with the character before it.
    const next = kept + char;
    if (plainTextLength(next) > max) {
      break;
    }
    kept = next;
  }
  return kept.trimEnd();
}
