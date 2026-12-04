import { Prisma } from '@prisma/client';

/**
 * `isUsableAccount` (@chantia/shared), as a Prisma `where` on `app_users`:
 * active, joined, and a person with a password. Every query that asks « may
 * this account be used? » — sign-in, the accounts to switch to, the count of
 * administrators, the guard's standing — spreads this, and nothing else.
 */
export const USABLE_ACCOUNT = {
  active: true,
  joinedAt: { not: null },
  person: { passwordHash: { not: null } },
} as const satisfies Prisma.UserWhereInput;
