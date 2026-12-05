import { Inject, Injectable } from '@nestjs/common';
import { ExternalRole, isUsableAccount, UserKind, UserRole } from '@chantia/shared';
import { StaleEditException } from '@shared/domain/exceptions/stale-edit.exception';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { SearchParams, SearchResult } from '@shared/domain/search.types';
import { getPrismaPagination } from '@shared/infrastructure/repositories/search-params';
import { User } from '../../domain/entities/user.entity';
import {
  AccountChanges,
  AccountChoice,
  AccountFieldChanges,
  UserRepositoryPort,
} from '../../domain/ports/user-repository.port';
import {
  EmailAlreadyUsedException,
  PersonGoneException,
  PersonSharedException,
  WorkerAlreadyLinkedException,
} from '../../domain/exceptions/identity.exceptions';
import { UserMapper, WITH_PERSON } from '../mappers/user.mapper';
import { ACCESS_SYNC, AccessSync, Transaction } from '@shared/auth';
import { TenantTransaction } from '@shared/prisma/tenant-prisma.client';
import { AccountPageQuery, IdentityPrismaService } from '../persistence/identity-prisma.service';
import { isMissingReference, isUniqueViolationOn, isWorkerLinkClash } from '../persistence/prisma-error';

/**
 * Accounts — a person in one company — always read with their person, and
 * always starting from the account: `app_users` is tenant-filtered, `people`
 * is not, so a person is only ever reached through an account of the caller's
 * company. Writes split them: the account's columns go to `app_users`, the
 * person's to `people` — and a company never writes a person another company
 * also has.
 */
@Injectable()
export class UserRepository implements UserRepositoryPort {
  constructor(
    private readonly prisma: IdentityPrismaService,
    @Inject(ACCESS_SYNC) private readonly access: AccessSync,
  ) {}

  /** Sign-in runs before any tenant is known: the usable account of that person used last. */
  async findSignInAccount(email: string): Promise<User | null> {
    // One query, whatever the person's accounts are, and the choice made here:
    // the time taken says nothing of whether one of them is usable.
    const rows = await this.prisma.user.findMany({
      where: { person: { email: User.normalizeEmail(email) } },
      orderBy: { createdAt: 'asc' },
      ...WITH_PERSON,
    });
    const usable = rows
      .filter((row) => isUsableAccount({ ...row, passwordHash: row.person.passwordHash }))
      .sort((a, b) => (b.lastUsedAt?.getTime() ?? -1) - (a.lastUsedAt?.getTime() ?? -1));
    const row = usable[0] ?? rows[0];
    return row ? UserMapper.toDomain(row) : null;
  }

  async findPersonIdByEmail(email: string): Promise<string | null> {
    return this.prisma.personIdByEmail(User.normalizeEmail(email));
  }

  spendAccountCodeTry(
    account: { id: string; organizationId: string },
    at: Date,
    limits: { max: number; windowMs: number },
  ): Promise<boolean> {
    return this.prisma.spendAccountCodeTry(account, at, limits);
  }

  giveBackAccountCodeTry(account: { id: string; organizationId: string }): Promise<void> {
    return this.prisma.giveBackAccountCodeTry(account);
  }

  async addAccount(user: User): Promise<User> {
    try {
      const row = await this.prisma.transaction(async (tx) => {
        const db = tx as unknown as TenantTransaction;
        // The person's row, as a deletion elsewhere takes it: they still exist
        // when their new account is written, or this waits and then fails.
        await this.prisma.lockPerson(user.personId, db);
        // The typed name rides on the account (toAccount): the person is untouched.
        return db.user.create({ data: { ...UserMapper.toAccount(user), personId: user.personId }, ...WITH_PERSON });
      });
      if (user.kind === UserKind.STAFF) {
        await this.access.fromRole({ id: row.id, organizationId: row.organizationId, role: row.role as UserRole });
      }
      return UserMapper.toDomain(row);
    } catch (error) {
      // Already an account of theirs here: what an existing address answers.
      if (isUniqueViolationOn(error, 'person_id')) {
        throw new EmailAlreadyUsedException(user.email);
      }
      // Removed since it was looked up: the caller starts over with a new person.
      if (isMissingReference(error)) {
        throw new PersonGoneException();
      }
      if (isWorkerLinkClash(error)) {
        throw new WorkerAlreadyLinkedException();
      }
      throw error;
    }
  }

  async accountChoicesOf(personId: string): Promise<AccountChoice[]> {
    const rows = await this.prisma.accountChoicesOf(personId);
    return rows.map((row) => ({
      accountId: row.id,
      organizationId: row.organizationId,
      organizationName: row.organizationName,
      role: row.role as UserRole,
      externalRole: row.externalRole as ExternalRole | null,
    }));
  }

  async openAccountOfPerson(personId: string, accountId: string, at: Date): Promise<User | null> {
    // Among the person's usable accounts only — the one query every id costs.
    const chosen = (await this.prisma.accountChoicesOf(personId)).find((row) => row.id === accountId);
    if (!chosen) {
      return null;
    }
    // Then in its own company, as a request there would: its tenant filter —
    // and on the condition that it is still usable at this instant: one
    // deactivated since it was listed is not opened.
    const row = await this.prisma.asCompany(chosen.organizationId, async () => {
      const count = await this.prisma.touchAccountUse({ id: accountId, organizationId: chosen.organizationId }, at, {
        usableOnly: true,
      });
      return count === 1 ? this.prisma.user.findUnique({ where: { id: accountId }, ...WITH_PERSON }) : null;
    });
    return row ? UserMapper.toDomain(row) : null;
  }

  /** An account at this address — in the caller's company when there is one (the tenant filter). */
  async findByEmail(email: string): Promise<User | null> {
    const row = await this.prisma.user.findFirst({
      where: { person: { email: User.normalizeEmail(email) } },
      orderBy: { createdAt: 'asc' },
      ...WITH_PERSON,
    });
    return row ? UserMapper.toDomain(row) : null;
  }

  async findById(id: string): Promise<User | null> {
    const row = await this.prisma.user.findUnique({ where: { id }, ...WITH_PERSON });
    return row ? UserMapper.toDomain(row) : null;
  }

  async findByWorkerId(workerId: string): Promise<User | null> {
    const row = await this.prisma.user.findUnique({ where: { workerId }, ...WITH_PERSON });
    return row ? UserMapper.toDomain(row) : null;
  }

  async search(params: SearchParams): Promise<SearchResult<User>> {
    const { skip, take, page } = getPrismaPagination(params);
    const filters = params.filters ?? {};
    // Searched and sorted on what the company may see — an invited name, not
    // the person's (visibleIdentity) — in SQL, which names the company itself.
    const { ids, total } = await this.prisma.accountPage({
      search: typeof filters.search === 'string' ? filters.search : undefined,
      role: typeof filters.role === 'string' ? filters.role : undefined,
      active: typeof filters.active === 'boolean' ? filters.active : undefined,
      sortField: params.sort?.field as AccountPageQuery['sortField'],
      sortOrder: params.sort?.order,
      skip,
      take,
    });
    // Then the rows, through the tenant-filtered client — in the page's order.
    const rows = await this.prisma.user.findMany({ where: { id: { in: ids } }, ...WITH_PERSON });
    const byId = new Map(rows.map((row) => [row.id, row]));
    return {
      items: ids.flatMap((id) => {
        const row = byId.get(id);
        return row ? [UserMapper.toDomain(row)] : [];
      }),
      total,
      page,
      limit: take ?? total,
    };
  }


  /**
   * A new account, with its person, and only that: it gets its role's base
   * profile. Every later write names its columns — `change` for what an
   * administrator edits, `update` for what a person does to their own account
   * — so that no write puts back a column somebody else changed meanwhile.
   */
  async save(user: User): Promise<User> {
    try {
      // The person first, then their account — together or not at all.
      const row = await this.prisma.transaction(async (tx) => {
        const db = tx as unknown as TenantTransaction;
        await db.person.create({ data: UserMapper.toPerson(user) });
        return db.user.create({ data: { ...UserMapper.toAccount(user), personId: user.personId }, ...WITH_PERSON });
      });
      // An outside party's accesses are chosen with its invitation, never derived from a role.
      if (user.kind === UserKind.STAFF) {
        await this.access.fromRole({ id: row.id, organizationId: row.organizationId, role: row.role as UserRole });
      }
      return UserMapper.toDomain(row);
    } catch (error) {
      if (isUniqueViolationOn(error, 'email')) {
        throw new EmailAlreadyUsedException(user.email);
      }
      if (isWorkerLinkClash(error)) {
        throw new WorkerAlreadyLinkedException();
      }
      throw error;
    }
  }

  /**
   * The fields present, and only them. A change of role or of activation may
   * take an administrator away: it is written under `keepingAnAdministrator`,
   * the account re-read there, under the lock, and `underLock` run on that
   * reading before anything is written — the role's base profile then follows
   * from what the account really was.
   *
   * A name is the person's: changed here only while the person has no account
   * in another company, which would see it change too.
   */
  async change(
    id: string,
    changes: AccountChanges,
    underLock?: (current: User, tx: Transaction) => Promise<void>,
  ): Promise<User> {
    try {
      return await this.write(id, changes, underLock);
    } catch (error) {
      if (isWorkerLinkClash(error)) {
        throw new WorkerAlreadyLinkedException();
      }
      throw error;
    }
  }

  private async write(
    id: string,
    changes: AccountChanges,
    underLock?: (current: User, tx: Transaction) => Promise<void>,
  ): Promise<User> {
    const account = { role: changes.role, active: changes.active, workerId: changes.workerId };
    const names = { firstName: changes.firstName?.trim(), lastName: changes.lastName?.trim() };
    const renames = names.firstName !== undefined || names.lastName !== undefined;

    type Current = { personId: string };
    // The account's row, written only if it is still as the change was made
    // on (expectedUpdatedAt): changed by someone else meanwhile, refused — and
    // the transaction with it, a person's rename included.
    const writeAccount = async (db: TenantTransaction, data: Record<string, unknown>) => {
      if (!changes.expectedUpdatedAt) {
        return db.user.update({ where: { id }, data, ...WITH_PERSON });
      }
      // The date set here, not left to @updatedAt: a change of the person's
      // name alone writes no column of the account, and an updateMany with
      // nothing to write matches nothing — it would read as « changed since ».
      const { count } = await db.user.updateMany({
        where: { id, updatedAt: changes.expectedUpdatedAt },
        data: { ...data, updatedAt: new Date() },
      });
      if (count !== 1) {
        throw new StaleEditException('account');
      }
      return db.user.findUniqueOrThrow({ where: { id }, ...WITH_PERSON });
    };
    const write = async (db: TenantTransaction, current: Current) => {
      // An invitation (not joined yet): the typed name is this company's own,
      // and only it changes — never the person, whom another company may have
      // invited too, and never a refusal that would say so.
      if (renames) {
        // The person's row first — an acceptance, a deletion, another
        // company's new account wait — then this account read again under
        // it: joined meanwhile, it is the person's name that changes.
        await this.prisma.lockPerson(current.personId, db);
        const fresh = await db.user.findUnique({ where: { id }, select: { joinedAt: true } });
        if (fresh && fresh.joinedAt === null) {
          const invited = { invitedFirstName: names.firstName, invitedLastName: names.lastName };
          return writeAccount(db, { ...account, ...invited });
        }
        if ((await this.prisma.allAccountIdsOf(current.personId, db)).some((other) => other !== id)) {
          throw new PersonSharedException();
        }
        await db.person.update({ where: { id: current.personId }, data: names });
      }
      return writeAccount(db, account);
    };

    if (changes.role === undefined && changes.active === undefined) {
      const row = await this.prisma.transaction(async (tx) => {
        const db = tx as unknown as TenantTransaction;
        const current = await db.user.findUnique({ where: { id }, select: { personId: true } });
        if (!current) {
          throw new ResourceNotFoundException('User', id);
        }
        return write(db, current);
      });
      return UserMapper.toDomain(row);
    }
    const located = await this.prisma.user.findUnique({ where: { id }, select: { organizationId: true } });
    if (!located) {
      throw new ResourceNotFoundException('User', id);
    }
    const row = await this.access.keepingAnAdministrator(located.organizationId, async (tx) => {
      const db = tx as unknown as TenantTransaction;
      const current = await db.user.findUnique({ where: { id }, ...WITH_PERSON });
      if (!current) {
        throw new ResourceNotFoundException('User', id);
      }
      await underLock?.(UserMapper.toDomain(current), tx);
      const written = await write(db, current);
      if (written.role !== current.role && written.kind === 'staff') {
        await this.access.fromRole(
          { id: written.id, organizationId: written.organizationId, role: written.role as UserRole },
          tx,
        );
      }
      return written;
    });
    return UserMapper.toDomain(row);
  }

  /**
   * What a person does to themselves — sign in, a password, a language — goes
   * to the person, whichever company they acted from; a cleared worker link,
   * to the account. Never an activation, never a role.
   */
  async update(id: string, changes: AccountFieldChanges): Promise<User> {
    const row = await this.prisma.transaction(async (tx) => {
      const db = tx as unknown as TenantTransaction;
      const current = await db.user.findUnique({ where: { id }, select: { personId: true, organizationId: true } });
      if (!current) {
        throw new ResourceNotFoundException('User', id);
      }
      const person = { lastLoginAt: changes.lastLoginAt, passwordHash: changes.passwordHash, locale: changes.locale };
      if (Object.values(person).some((value) => value !== undefined)) {
        await db.person.update({ where: { id: current.personId }, data: person });
      }
      // A sign-in is this account's last use too — the next one opens it
      // again — noted without changing the account's version.
      if (changes.lastLoginAt) {
        await this.prisma.touchAccountUse({ id, organizationId: current.organizationId }, changes.lastLoginAt, { tx: db });
      }
      // A cleared worker link is a real change of the account: its version moves.
      if (changes.workerId !== undefined) {
        return db.user.update({ where: { id }, data: { workerId: changes.workerId }, ...WITH_PERSON });
      }
      return db.user.findUniqueOrThrow({ where: { id }, ...WITH_PERSON });
    });
    return UserMapper.toDomain(row);
  }

  /** Every account of the person this account belongs to — to close all their sessions at once. */
  async accountIdsOfPerson(id: string): Promise<string[]> {
    // The person found whatever company asks: a session's theft is followed
    // into every company the person works for, not only the caller's.
    const personId = await this.prisma.personIdOfAccount(id);
    return personId ? this.prisma.allAccountIdsOf(personId) : [];
  }


  /**
   * The account and its accesses together, never leaving the company without
   * an administrator — and the person too when this was their last account:
   * a person with no account has nothing to sign in to.
   */
  async delete(id: string): Promise<void> {
    const row = await this.prisma.user.findUnique({ where: { id }, select: { organizationId: true, personId: true } });
    if (!row) {
      return;
    }
    await this.access.keepingAnAdministrator(row.organizationId, async (tx) => {
      const db = tx as unknown as TenantTransaction;
      // The person before the account (one order for everyone): a deletion in
      // another company waits, then sees this one gone — the last of the two
      // removes the person, never neither.
      await this.prisma.lockPerson(row.personId, db);
      await db.user.delete({ where: { id } });
      await this.access.forget(id, tx);
      // Their last account anywhere — not merely the last one in this company.
      if ((await this.prisma.allAccountIdsOf(row.personId, db)).length === 0) {
        await db.person.delete({ where: { id: row.personId } });
      }
    });
  }
}
