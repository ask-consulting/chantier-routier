import type { HseEventRow } from './hse.port';

/** An action decided after a report, as stored: accounts by id — named when read. */
export interface HseActionRow {
  id: string;
  requestId: string;
  /** Null once its report is anonymised, as `withdrawReason`. */
  text: string | null;
  /** `YYYY-MM-DD`. */
  dueOn: string | null;
  ownerId: string | null;
  createdById: string | null;
  doneAt: Date | null;
  doneById: string | null;
  withdrawnAt: Date | null;
  withdrawnById: string | null;
  withdrawReason: string | null;
}

export interface NewHseAction {
  requestId: string;
  text: string;
  dueOn: string | null;
  ownerId: string | null;
}

/** What is written after a report (docs/36 §2.3), decided on the report as it stands under its lock. */
export type HseFollowUp =
  | { kind: 'add'; action: NewHseAction }
  | { kind: 'done'; actionId: string }
  | { kind: 'withdraw'; actionId: string; reason: string }
  | { kind: 'close'; reason: string };

export interface HseActionPort {
  /** The report whose action was added under this key, of any worksite of the company. */
  eventOfRequest(requestId: string): Promise<string | null>;
  /** The accounts whose access covers the worksite, by id — active or not, theirs or an outside party's: the directory says which. */
  accountsOn(worksiteId: string): Promise<string[]>;
  /**
   * In one transaction, the report's row locked: `decide` reads it whole as it
   * stands, throws its refusal, or says what to write, by `byId` — null:
   * nothing. Gives the report read again; null: none of this worksite.
   * Throws `HseRequestIdTakenException` on the key's unique index.
   */
  follow(on: { organizationId: string; worksiteId: string; eventId: string; byId: string }, decide: (event: HseEventRow) => HseFollowUp | null): Promise<{ event: HseEventRow; written: boolean } | null>;
}

export const HSE_ACTION_PORT = Symbol('HseActionPort');
