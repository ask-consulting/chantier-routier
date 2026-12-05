import { UnauthorizedException } from '@nestjs/common';
import type { AccountDirectory } from './account-directory.port';

/** The label of an author whose account shows no name. */
export const UNNAMED_AUTHOR = 'Compte sans nom';

/** An author as a write freezes it: the account, and how it is shown. */
export interface NamedAuthor {
  id: string;
  label: string;
}

/**
 * The author as a business write keeps it (#115): the name the company sees
 * of the account — identity's `visibleIdentity`, through the directory —
 * never its email, which an outside party reading the record must not see.
 * No name to show: a neutral label, still not the email. An account no longer
 * active writes nothing. Read before the write's transaction: the label is
 * frozen as it was then, as every author label is.
 */
export async function namedAuthor(accounts: AccountDirectory, id: string): Promise<NamedAuthor> {
  const [account] = await accounts.activeNames([id]);
  if (!account) {
    throw new UnauthorizedException('Account disabled');
  }
  return { id, label: `${account.firstName} ${account.lastName}`.trim() || UNNAMED_AUTHOR };
}
