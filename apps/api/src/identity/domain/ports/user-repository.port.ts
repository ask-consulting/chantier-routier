import type { Transaction } from '@shared/auth';
import { ExternalRole, Locale, UserRole } from '@chantia/shared';
import { SearchParams, SearchResult } from '@shared/domain/search.types';
import { User } from '../entities/user.entity';

/**
 * Scoped to the caller's organization by the Prisma layer (see
 * docs/09-multi-tenant.md), so no signature carries an `organizationId`: an
 * account of another tenant is simply not found.
 *
 * The exception is `findByEmail`, which login calls *before* any tenant is
 * known — an unauthenticated request runs unfiltered, so the lookup reaches
 * every organization, as it must.
 */
/** What an administrator may change of an account. */
export interface AccountChanges {
  firstName?: string;
  lastName?: string;
  role?: UserRole;
  active?: boolean;
  workerId?: string | null;
  /** Written only if the account is still as read then; otherwise StaleEditException. */
  expectedUpdatedAt?: Date;
}

/** The columns `update` may write. */
export interface AccountFieldChanges {
  /** A sign-in: the person's time, and this account's `lastUsedAt` with it. */
  lastLoginAt?: Date;
  passwordHash?: string;
  locale?: Locale;
  workerId?: null;
}

export interface AccountChoice {
  accountId: string;
  organizationId: string;
  organizationName: string;
  role: UserRole;
  externalRole: ExternalRole | null;
}

export interface UserRepositoryPort {
  /** Lookup by login identifier. The email is expected already normalised. */
  findByEmail(email: string): Promise<User | null>;
  /**
   * The account a sign-in with this email opens: the usable one (active,
   * joined, a password) used last — never a deactivated one, nor an
   * invitation. None usable: the person's first account, so the answer stays
   * what it was (wrong password, or a disabled account after the right one).
   */
  findSignInAccount(email: string): Promise<User | null>;
  /** The person behind this address, in any company — an id, nothing else of them. */
  findPersonIdByEmail(email: string): Promise<string | null>;
  /**
   * A new account for a person who already has one elsewhere (PR 2b): only the
   * account is written, under the person's lock, with the name and language
   * the inviting company typed — shown to it until the person joins. Their
   * person is never touched. An account they already have here: 409.
   */
  addAccount(user: User): Promise<User>;
  /**
   * One try on the account's allowance of wrong invitation codes (#126): at
   * most `max` in `windowMs`, across every link and invitation it had. False
   * when spent. Given back when the code was right.
   */
  spendAccountCodeTry(account: { id: string; organizationId: string }, at: Date, limits: { max: number; windowMs: number }): Promise<boolean>;
  giveBackAccountCodeTry(account: { id: string; organizationId: string }): Promise<void>;
  /** The person's usable accounts in every company — for them to choose from, nothing else. */
  accountChoicesOf(personId: string): Promise<AccountChoice[]>;
  /**
   * Opens one of the person's usable accounts — in its own company — and
   * notes its use: what a switch signs in to. Null for any other id: unknown,
   * another person's, deactivated, not joined.
   */
  openAccountOfPerson(personId: string, accountId: string, at: Date): Promise<User | null>;
  findById(id: string): Promise<User | null>;
  /**
   * The account attached to an HR record, if there is one.
   *
   * `app_users.worker_id` is unique, so this returns at most one row. Used when
   * a worker is deleted: the column is a **soft** reference — no foreign key
   * crosses the schema boundary — so nothing in the database clears it, and the
   * application has to.
   */
  findByWorkerId(workerId: string): Promise<User | null>;
  search(params: SearchParams): Promise<SearchResult<User>>;
  /** A new account — never a later write: see `change` and `update`. */
  save(user: User): Promise<User>;
  /**
   * What an administrator edits: the fields present, and only them. Role or
   * activation are written under the administrators' lock, the account re-read
   * there and handed to `underLock` first, which may refuse.
   */
  change(
    id: string,
    changes: AccountChanges,
    underLock?: (current: User, tx: Transaction) => Promise<void>,
  ): Promise<User>;
  /**
   * Writes these columns of an existing account, and only them — never its
   * activation nor its role. For what a person does to their own account
   * (signing in, a password, a language) or a link cleared: such a write may
   * run at the moment an administrator deactivates or demotes them, and must
   * not put back what was there. Returns the account as it now stands.
   */
  update(id: string, changes: AccountFieldChanges): Promise<User>;
  /** Every account of the person this one belongs to, in any company — ids only. */
  accountIdsOfPerson(id: string): Promise<string[]>;
  delete(id: string): Promise<void>;
}

export const USER_REPOSITORY_PORT = Symbol('UserRepositoryPort');
