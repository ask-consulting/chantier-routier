/**
 * The one definition of an account somebody can use — sign in to, switch to,
 * count as an administrator (PR 2b). Three conditions, all needed:
 *
 * - **active**: the company has not switched it off;
 * - **joined**: the person accepted it. An invitation is an account not yet
 *   joined — even for a person who already signs in elsewhere;
 * - **a password**: the person has something to sign in with.
 *
 * The database says the same in `USABLE_ACCOUNT` (apps/api, shared/accounts):
 * the two are kept side by side, and tested together.
 */
export function isUsableAccount(account: {
  active: boolean;
  joinedAt: Date | string | null;
  passwordHash: string | null;
}): boolean {
  return account.active && account.joinedAt !== null && account.passwordHash !== null;
}
