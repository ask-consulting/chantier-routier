import { Prisma } from '@prisma/client';
import { Locale } from '@chantia/shared';

/** What an account row carries of its invitation, and of its person. */
export interface IdentitySource {
  joinedAt: Date | null;
  invitedFirstName: string | null;
  invitedLastName: string | null;
  invitedLocale: string | null;
  person: { firstName: string; lastName: string; locale: string; lastLoginAt: Date | null };
}

export interface VisibleIdentity {
  firstName: string;
  lastName: string;
  locale: Locale;
  lastLoginAt: Date | null;
}

/**
 * Who an account is, as its company may see it — the ONE place that decides
 * (PR 2b). A person invited by a second company, under the name that company
 * typed, is shown under that name and language, with no sign-in, until they
 * join: the person's own would tell the company they exist elsewhere. Joined,
 * the account shows the person.
 *
 * Every reader of an account goes through here: the mapper (every response,
 * every email built from an account), the account directory (a worksite's
 * team, authors, labels). The list's search and sort say the same in SQL
 * (`VISIBLE_FIRST_NAME`, `VISIBLE_LAST_NAME` below), next to it on purpose.
 */
export function visibleIdentity(account: IdentitySource): VisibleIdentity {
  const invited = account.joinedAt === null && account.invitedFirstName !== null;
  return invited
    ? {
        firstName: account.invitedFirstName!,
        lastName: account.invitedLastName ?? '',
        locale: (account.invitedLocale ?? account.person.locale) as Locale,
        lastLoginAt: null,
      }
    : {
        firstName: account.person.firstName,
        lastName: account.person.lastName,
        locale: account.person.locale as Locale,
        // Not joined yet (a new person's invitation): no sign-in to show either.
        lastLoginAt: account.joinedAt === null ? null : account.person.lastLoginAt,
      };
}

/** `visibleIdentity`'s names in SQL, on `app_users u JOIN people p`: for search and sort. */
export const VISIBLE_FIRST_NAME = Prisma.sql`(CASE WHEN u."joined_at" IS NULL AND u."invited_first_name" IS NOT NULL THEN u."invited_first_name" ELSE p."first_name" END)`;
export const VISIBLE_LAST_NAME = Prisma.sql`(CASE WHEN u."joined_at" IS NULL AND u."invited_first_name" IS NOT NULL THEN COALESCE(u."invited_last_name", '') ELSE p."last_name" END)`;
