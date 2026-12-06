/**
 * The fillers that are letters to Unicode yet show nothing — U+115F, U+1160,
 * U+3164, U+FFA0 (Hangul fillers). Written out, never hidden.
 */
const BLANK_LETTERS = String.raw`\u115F\u1160\u3164\uFFA0`;

/**
 * One letter or digit that shows, in any script: not a space, not a
 * zero-width mark, not a filler. What a required text — a reason, a name — must
 * hold at least once; the API and the forms apply the same rule.
 */
export const SOMETHING_SAID = new RegExp(String.raw`(?![` + BLANK_LETTERS + String.raw`])[\p{L}\p{N}]`, 'u');

/** Whether a text says something: at least one letter or digit that shows. */
export function saysSomething(text: string): boolean {
  return SOMETHING_SAID.test(text);
}
