/**
 * The names of the company's accounts, for a module that shows people —
 * asked of identity, which owns them, never read from its tables. Declared
 * here by its consumers; identity provides it.
 */
export const ACCOUNT_DIRECTORY = Symbol('AccountDirectory');

export interface AccountName {
  id: string;
  firstName: string;
  lastName: string;
}

export interface AccountDirectory {
  /**
   * Of these account ids, the active ones of the caller's company, with their
   * names — last name, then first name. An id of another company reads as
   * unknown: it is simply left out.
   */
  /** `staffOnly`: the company's own accounts, no outside party. */
  activeNames(accountIds: readonly string[], options?: { staffOnly?: boolean }): Promise<AccountName[]>;
}
