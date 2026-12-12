import type { ISubcontract } from '@chantia/shared';

/** A contract as the phone knows it: in memory only, and no amount — a percent is progress, not money. */
export interface Contract {
  id: string;
  label: string;
  supplierName: string;
  stated: { percent: number; on: string } | null;
}

/** Only what the choice shows: the amounts the API sends under `budget:read` are dropped here, before the cache. */
export const contractOf = ({ id, label, supplierName, lastStatement }: ISubcontract): Contract => ({ id, label, supplierName, stated: lastStatement && { percent: lastStatement.percent, on: lastStatement.on } });

const asRead = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase();
/** How far it is stated, and when: one text to compare. */
const statedAs = ({ stated }: Contract) => (stated ? `${stated.percent} ${stated.on}` : '');
const nameOf = ({ label, supplierName }: Contract) => JSON.stringify([asRead(label), asRead(supplierName)]);

/**
 * The contracts to choose from. Two of the same works and company are told
 * apart by what is stated of each, as on the web without the amounts; those nothing tells apart are not offered, but
 * said: none is picked by chance.
 */
export function contractChoices(contracts: readonly Contract[]): { offered: (Contract & { twin: boolean })[]; alike: Contract[] } {
  const offered: (Contract & { twin: boolean })[] = [];
  const alike = new Map<string, Contract>();
  for (const one of contracts) {
    const twins = contracts.filter((other) => other.id !== one.id && nameOf(other) === nameOf(one));
    if (twins.some((other) => statedAs(other) === statedAs(one))) {
      alike.set(nameOf(one), one);
    } else {
      offered.push({ ...one, twin: twins.length > 0 });
    }
  }
  return { offered, alike: [...alike.values()] };
}

/** What is known of the worksite's contracts as the expense is entered. */
export type Contracts =
  | { kind: 'reading' | 'denied' | 'none' }
  | { kind: 'unread'; offline: boolean }
  | ({ kind: 'list' } & ReturnType<typeof contractChoices>);

/** The one chosen is no longer there: another to choose, or no list left to choose from (the web's words). */
export const goneWords = ({ kind }: Contracts): string => (kind === 'denied' || kind === 'none' ? 'expense.contractGoneNoList' : 'expense.contractGone');

/** The person's answer there: a contract, or none (`null`) — `unseen` when « none » was said with no contract shown. */
export interface ContractChoice {
  worksiteId: string;
  id: string | null;
  unseen: boolean;
}

/**
 * The contract to send, `null` outside any, `undefined` while it is still to
 * be said. A contract chosen then gone is never turned into « outside » by
 * itself; nor is « outside », chosen without the list, kept once it is read.
 */
export function contractAnswer(contracts: Contracts, choice: ContractChoice | null): string | null | undefined {
  switch (contracts.kind) {
    case 'reading':
      return undefined;
    case 'denied':
    case 'none':
      return choice?.id ? undefined : null;
    case 'unread':
      return choice?.id === null ? null : undefined;
    case 'list':
      if (choice?.id === null) {
        return choice.unseen ? undefined : null;
      }
      return contracts.offered.find((one) => one.id === choice?.id)?.id;
  }
}
