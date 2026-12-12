import { saysSomething } from './says-something';

/** What tells a worker from another of the same name, in a list to choose from. Both missing for everyone else. */
export interface ITellsApart {
  /** The trade on their file, when it says one: shown after the name. */
  qualification?: string;
  /** Of this one, nothing here says which of the same name they are: no trade on their file, or another's is the same. Said by person, never of the whole group. */
  alike?: true;
}

/** As a person reads it: the case, the spaces and the marks that do not show set aside. */
const asRead = (text: string) => text.normalize('NFKC').replace(/\p{Cf}/gu, '').replace(/\s+/g, ' ').trim().toLowerCase();

const counted = (texts: readonly string[]) => {
  const times = new Map<string, number>();
  for (const text of texts) {
    times.set(text, (times.get(text) ?? 0) + 1);
  }
  return times;
};

/**
 * Of a list of workers to choose from, what is said of each besides the name
 * — in the list's order. A trade is only said of those whose name another of
 * the list has too: of anyone else, the list says the name alone. Trades are
 * compared as the names are.
 */
export function tellApart<T extends { name: string; qualification?: string | null }>(workers: readonly T[]): ITellsApart[] {
  const read = workers.map(({ name, qualification }) => {
    const trade = qualification && saysSomething(qualification) ? qualification.trim() : null;
    return { trade, name: asRead(name), whole: JSON.stringify([asRead(name), asRead(trade ?? '')]) };
  });
  const names = counted(read.map(({ name }) => name));
  const wholes = counted(read.map(({ whole }) => whole));
  return read.map(({ name, whole, trade }) => {
    if (names.get(name) === 1) {
      return {};
    }
    if (trade === null) {
      return { alike: true };
    }
    return wholes.get(whole) === 1 ? { qualification: trade } : { qualification: trade, alike: true };
  });
}
