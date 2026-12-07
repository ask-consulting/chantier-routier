/**
 * A name put in a sentence, isolated (first strong, U+2068 … U+2069): a Latin
 * name in an Arabic sentence, or the reverse, keeps the punctuation around it
 * where the sentence put it.
 */
export const isolate = (name: string) => `\u2068${name}\u2069`;
