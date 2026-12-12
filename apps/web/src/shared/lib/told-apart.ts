import type { ITellsApart } from '@chantia/shared';

/** A name inside a sentence of the other script: it keeps its own side. */
export const isolate = (text: string) => `\u2068${text}\u2069`;

/**
 * A worker in a list to choose from: the name — and the trade after it, when
 * the list says one because another has the same name (`tellApart`, shared).
 * Each part isolated then: an Arabic name and a French trade keep their own side.
 */
export const toldApart = ({ name, qualification }: ITellsApart & { name: string }): string =>
  qualification ? `${isolate(name)} · ${isolate(qualification)}` : name;
