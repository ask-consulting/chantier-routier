import { Inject, Injectable } from '@nestjs/common';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';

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
  ) {}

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
