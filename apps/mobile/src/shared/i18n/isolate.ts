/**
 * A quantity with its unit inside a sentence shown: isolated left to right, so
 * an Arabic sentence never turns « 12 t » round (docs/24 §5). Never in what is
 * read aloud: a reader reads the words, not the marks.
 */
export const leftToRight = (text: string) => `\u2066${text}\u2069`;
