import { tellApart, type ITellsApart } from '@chantia/shared';

const isolate = (text: string) => `\u2068${text}\u2069`;

/** What the API says of a worker besides the name, and nothing else it may say of them. */
export const saidApart = ({ qualification, alike }: ITellsApart): ITellsApart => ({ ...(qualification ? { qualification } : {}), ...(alike === true ? { alike } : {}) });

/** A worker's name in a list to choose from; of two who have the same, the trade too, and « same name » when it does not say which is which. */
export function workerLabel(name: string, { qualification, alike }: ITellsApart, t: (key: string, values?: Record<string, string>) => string): string {
  const who = qualification ? `${isolate(name)} · ${isolate(qualification)}` : name;
  return alike ? t('sameName.alike', { who: isolate(who) }) : who;
}

/** The worksites' names, in their order: the code too when two have the same. */
export function worksiteLabels(worksites: readonly { name: string; code: string }[]): string[] {
  const apart = tellApart(worksites.map(({ name, code }) => ({ name, qualification: code })));
  return worksites.map(({ name }, index) => (apart[index]?.qualification ? `${isolate(name)} · ${isolate(apart[index].qualification)}` : name));
}
