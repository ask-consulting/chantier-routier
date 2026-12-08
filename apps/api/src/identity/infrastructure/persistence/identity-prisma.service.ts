import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { TenantContext } from '@shared/tenant/tenant-context';
import { VISIBLE_FIRST_NAME, VISIBLE_LAST_NAME } from '../mappers/visible-identity';

/** The keys the accounts list sorts on (GetUsersDto's list), and what each means in SQL. */
const SORT_KEYS = {
  lastName: VISIBLE_LAST_NAME,
  firstName: VISIBLE_FIRST_NAME,
  email: Prisma.sql`p."email"`,
  role: Prisma.sql`u."role"`,
  active: Prisma.sql`u."active"`,
  createdAt: Prisma.sql`u."created_at"`,
} as const;

export interface AccountChoiceRow {
  id: string;
  organizationId: string;
  organizationName: string;
  role: string;
  externalRole: string | null;
}

export interface AccountPageQuery {
  search?: string;
  role?: string;
  active?: boolean;
  sortField?: keyof typeof SORT_KEYS;
  sortOrder?: 'asc' | 'desc';
  skip?: number;
  take?: number;
}

/**
 * Only the delegates the identity context owns — no worksites, no workers.
 * Typed as a `Pick`, so reaching across the boundary is a compile error rather
 * than a code-review catch.
 *
 * Derived from the *extended* client: its delegates are a distinct type from the
 * plain `Prisma.TransactionClient`, and taking them from the source keeps the
 * tenant filter visible in the types instead of quietly cast away.
 */
export type IdentityTransactionClient = Pick<
  TenantPrismaClient,
  'organization' | 'user' | 'person' | 'refreshToken'
>;

/**
 * The person's row, FOR UPDATE, on the transaction given: see
 * `IdentityPrismaService.lockPerson`. A function too, for the repositories
 * that hold the client itself (the invitations').
 */
export async function lockPerson(
  personId: string,
  tx: { $queryRaw: TenantPrismaClient['$queryRaw'] },
): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM "identity"."people" WHERE "id" = ${personId}::uuid FOR UPDATE`;
}

/**
 * Narrow database facade for the identity context.
 *
 * Today it wraps the shared client, but it exposes strictly the three identity
 * tables. That keeps the extraction mechanical: point this class at its own
 * client and the repositories above it do not change.
 *
 * It uses the tenant-filtered client like everything else — `app_user` carries
 * an `organizationId`, so listing or updating accounts is automatically confined
 * to the caller's organization. Login, register and refresh run without an
 * access token and are therefore un-scoped by the same rule, which is exactly
 * what they need: they look an account up before any tenant is known.
 */
@Injectable()
export class IdentityPrismaService {
  constructor(
    @Inject(TENANT_PRISMA)
    private readonly prisma: TenantPrismaClient,
    private readonly tenant: TenantContext,
  ) {}

  /**
   * One page of the company's accounts, by id, searched and sorted on what
   * the company may see (`visibleIdentity`): the invited name of a person not
   * yet joined, never theirs. Raw SQL — the only way to sort on that — so the
   * company is named here, from the same context the tenant filter reads.
   */
  async accountPage(query: AccountPageQuery): Promise<{ ids: string[]; total: number }> {
    const organizationId = this.tenant.current();
    if (!organizationId) {
      throw new Error('Listing accounts needs a company');
    }
    const conditions = [Prisma.sql`u."organization_id" = ${organizationId}::uuid`];
    if (query.role !== undefined) {
      conditions.push(Prisma.sql`u."role"::text = ${query.role}`);
    }
    if (query.active !== undefined) {
      conditions.push(Prisma.sql`u."active" = ${query.active}`);
    }
    const search = query.search?.trim();
    if (search) {
      const pattern = `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      conditions.push(
        Prisma.sql`(${VISIBLE_FIRST_NAME} ILIKE ${pattern} OR ${VISIBLE_LAST_NAME} ILIKE ${pattern} OR p."email"::text ILIKE ${pattern})`,
      );
    }
    const where = Prisma.join(conditions, ' AND ');
    const direction = query.sortOrder === 'desc' ? Prisma.raw('DESC') : Prisma.raw('ASC');
    const sortKey = SORT_KEYS[query.sortField ?? 'lastName'];
    const page =
      query.take === undefined ? Prisma.empty : Prisma.sql`LIMIT ${query.take} OFFSET ${query.skip ?? 0}`;
    const from = Prisma.sql`FROM "identity"."app_users" u JOIN "identity"."people" p ON p."id" = u."person_id" WHERE ${where}`;

    const [rows, [{ total }]] = await Promise.all([
      this.prisma.$queryRaw<{ id: string }[]>`SELECT u."id"::text AS "id" ${from} ORDER BY ${sortKey} ${direction}, ${VISIBLE_FIRST_NAME} ${direction}, u."id" ${page}`,
      this.prisma.$queryRaw<{ total: number }[]>`SELECT count(*)::int AS "total" ${from}`,
    ]);
    return { ids: rows.map((row) => row.id), total };
  }

  get organization(): TenantPrismaClient['organization'] {
    return this.prisma.organization;
  }

  get user(): TenantPrismaClient['user'] {
    return this.prisma.user;
  }

  /**
   * People are outside the tenant (no organization): read one only through an
   * account of the caller's company — `user` with `include: { person }` — and
   * write one only when no other company has them (see `UserRepository`).
   */
  get person(): TenantPrismaClient['person'] {
    return this.prisma.person;
  }

  /**
   * Every account of a person, **in every company**, by id only. The tenant
   * filter would show the caller's company alone — and a person's password,
   * their removal, a change of their name concern all of them. Raw SQL on
   * purpose, and nothing but ids comes out: never another company's data.
   */
  async allAccountIdsOf(personId: string, tx?: { $queryRaw: TenantPrismaClient['$queryRaw'] }): Promise<string[]> {
    const db = tx ?? this.prisma;
    const rows = await db.$queryRaw<{ id: string }[]>`SELECT "id"::text AS "id" FROM "identity"."app_users" WHERE "person_id" = ${personId}::uuid`;
    return rows.map((row) => row.id);
  }

  /**
   * Takes the person's row for the rest of the transaction. Everything that
   * decides on « the person's other accounts » — a rename, a deletion, a new
   * account — takes it first, after the company's lock and before any
   * account row: one order, so two companies acting on one person wait for
   * each other instead of each deciding on what the other is undoing.
   */
  async lockPerson(personId: string, tx: { $queryRaw: TenantPrismaClient['$queryRaw'] }): Promise<void> {
    await lockPerson(personId, tx);
  }

  /**
   * Notes an account's use — a sign-in, a switch to it — WITHOUT changing its
   * version: raw SQL, so @updatedAt is not set, and a change an administrator
   * made on the account's copy before is not refused as « changed meanwhile »
   * because its owner signed in. The company named, as every raw query.
   * `usableOnly`: only if the account is active and joined at this instant.
   * How many rows (0 or 1).
   */
  async touchAccountUse(
    account: { id: string; organizationId: string },
    at: Date,
    options: { usableOnly?: boolean; tx?: { $executeRaw: TenantPrismaClient['$executeRaw'] } } = {},
  ): Promise<number> {
    const db = options.tx ?? this.prisma;
    return options.usableOnly
      ? db.$executeRaw`UPDATE "identity"."app_users" SET "last_used_at" = ${at} WHERE "id" = ${account.id}::uuid AND "organization_id" = ${account.organizationId}::uuid AND "active" AND "joined_at" IS NOT NULL`
      : db.$executeRaw`UPDATE "identity"."app_users" SET "last_used_at" = ${at} WHERE "id" = ${account.id}::uuid AND "organization_id" = ${account.organizationId}::uuid`;
  }

  /**
   * « Mes appareils »: the person's live sessions, in every company — the last
   * token of each chain, with chosen fields only (no hash, no address). Raw
   * SQL, which the tenant filter does not narrow: asked by the person, about
   * themselves (docs/09, the exceptions).
   */
  async liveSessionsOfPerson(accountId: string): Promise<LiveSessionRow[]> {
    return this.prisma.$queryRaw<LiveSessionRow[]>`
      SELECT DISTINCT ON (t."session_id")
        t."session_id"::text AS "id",
        t."user_agent" AS "userAgent",
        o."name" AS "organizationName",
        t."created_at" AS "lastActiveAt",
        (SELECT min(f."created_at") FROM "identity"."refresh_tokens" f WHERE f."session_id" = t."session_id") AS "since"
      FROM "identity"."refresh_tokens" t
      JOIN "identity"."app_users" u ON u."id" = t."user_id"
      JOIN "identity"."organizations" o ON o."id" = u."organization_id"
      WHERE t."user_id" IN (${accountsOfSamePerson(accountId)})
        AND t."revoked_at" IS NULL AND t."expires_at" > now()
      ORDER BY t."session_id", t."created_at" DESC`;
  }

  /**
   * Ends one of the person's sessions — every token of its chain. False when
   * the person has no live session by that id: someone else's and an unknown
   * one alike. Repeated while one of its tokens still stands: a refresh that
   * committed during the first pass made a token the pass could not see.
   */
  async revokeSessionOfPerson(accountId: string, sessionId: string): Promise<boolean> {
    let revoked = 0;
    for (let pass = 0; pass < 5; pass += 1) {
      revoked += await this.prisma.$executeRaw`
        UPDATE "identity"."refresh_tokens" SET "revoked_at" = now()
        WHERE "session_id" = ${sessionId}::uuid AND "revoked_at" IS NULL AND "expires_at" > now()
          AND "user_id" IN (${accountsOfSamePerson(accountId)})`;
      if (!(await this.standsForPerson(accountId, Prisma.sql`"session_id" = ${sessionId}::uuid`))) {
        return revoked > 0;
      }
    }
    return revoked > 0;
  }

  /** Ends every session of the person but `keep` — never the one asking. */
  async revokeOtherSessionsOfPerson(accountId: string, keep: string): Promise<void> {
    for (let pass = 0; pass < 5; pass += 1) {
      await this.prisma.$executeRaw`
        UPDATE "identity"."refresh_tokens" SET "revoked_at" = now()
        WHERE "session_id" <> ${keep}::uuid AND "revoked_at" IS NULL AND "expires_at" > now()
          AND "user_id" IN (${accountsOfSamePerson(accountId)})`;
      if (!(await this.standsForPerson(accountId, Prisma.sql`"session_id" <> ${keep}::uuid`))) {
        return;
      }
    }
  }

  private async standsForPerson(accountId: string, which: Prisma.Sql): Promise<boolean> {
    const [{ stands }] = await this.prisma.$queryRaw<{ stands: boolean }[]>`
      SELECT EXISTS (
        SELECT 1 FROM "identity"."refresh_tokens"
        WHERE ${which} AND "revoked_at" IS NULL AND "expires_at" > now()
          AND "user_id" IN (${accountsOfSamePerson(accountId)})
      ) AS "stands"`;
    return stands;
  }

  /** The person an account belongs to, whatever company asks — an id, nothing else. */
  async personIdOfAccount(accountId: string): Promise<string | null> {
    const rows = await this.prisma.$queryRaw<{ personId: string }[]>`SELECT "person_id"::text AS "personId" FROM "identity"."app_users" WHERE "id" = ${accountId}::uuid`;
    return rows[0]?.personId ?? null;
  }

  /**
   * The person signing in with this address, in any company — their id only.
   * Raw SQL on purpose: an invitation must know the person exists to give them
   * a second account, and nothing else of them comes out.
   */
  async personIdByEmail(email: string): Promise<string | null> {
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`SELECT "id"::text AS "id" FROM "identity"."people" WHERE "email" = ${email}`;
    return rows[0]?.id ?? null;
  }

  /**
   * The accounts a person may switch to, in every company — usable ones only
   * (active, joined, with a password: USABLE_ACCOUNT's rule), with the name of
   * their company and their role. Raw SQL, which the tenant filter does not
   * narrow: asked by the person themselves, about themselves, and nothing else
   * of those companies comes out.
   */
  async accountChoicesOf(personId: string): Promise<AccountChoiceRow[]> {
    return this.prisma.$queryRaw<AccountChoiceRow[]>`
      SELECT u."id"::text AS "id", u."organization_id"::text AS "organizationId", o."name" AS "organizationName",
             u."role"::text AS "role", u."external_role"::text AS "externalRole"
      FROM "identity"."app_users" u
      JOIN "identity"."people" p ON p."id" = u."person_id"
      JOIN "identity"."organizations" o ON o."id" = u."organization_id"
      WHERE u."person_id" = ${personId}::uuid
        AND u."active" AND u."joined_at" IS NOT NULL AND p."password_hash" IS NOT NULL
      ORDER BY u."last_used_at" DESC NULLS LAST, o."name", u."id"`;
  }

  /**
   * `work` as a request of that company would run: its tenant filter, not the
   * caller's. For a switch only — opening the account the person chose, among
   * their own (accountChoicesOf) — never to reach into a company otherwise.
   */
  asCompany<T>(organizationId: string, work: () => Promise<T>): Promise<T> {
    // Awaited in here: a Prisma query runs when awaited, not when made — the
    // await outside would run it under the caller's company.
    return this.tenant.run(async () => {
      this.tenant.set(organizationId);
      return await work();
    });
  }

  get refreshToken(): TenantPrismaClient['refreshToken'] {
    return this.prisma.refreshToken;
  }

  get assistantConsent(): TenantPrismaClient['assistantConsent'] {
    return this.prisma.assistantConsent;
  }

  transaction<T>(handler: (tx: IdentityTransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction((tx) => handler(tx));
  }
}

/** A live session as « Mes appareils » reads it: chosen fields, nothing else. */
export interface LiveSessionRow {
  id: string;
  userAgent: string | null;
  organizationName: string;
  lastActiveAt: Date;
  since: Date;
}

/** Every account of the person the given account belongs to — the account itself included. */
function accountsOfSamePerson(accountId: string): Prisma.Sql {
  return Prisma.sql`SELECT mine."id" FROM "identity"."app_users" mine
    JOIN "identity"."app_users" me ON me."person_id" = mine."person_id"
    WHERE me."id" = ${accountId}::uuid`;
}
