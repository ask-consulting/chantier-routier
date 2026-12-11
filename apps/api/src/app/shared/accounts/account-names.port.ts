import type { AccountName } from './account-directory.port';

/** The names of accounts that did something, for what tells it after (the activity feed): asked of identity, as the directory's. */
export const ACCOUNT_NAMES = Symbol('AccountNames');

export interface AccountNames {
  /**
   * Of these account ids, those of the caller's company, active or not, with
   * the names it may see: who did something before being disabled is still
   * named for it. An erased account, or one of another company, is not there.
   */
  names(accountIds: readonly string[]): Promise<AccountName[]>;
}
