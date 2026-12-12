import { Inject, Injectable } from '@nestjs/common';
import { InvitationStatus } from '@chantia/shared';
import { Prisma } from '@prisma/client';
import { SearchResult } from '@shared/domain/search.types';
import { getPrismaPagination } from '@shared/infrastructure/repositories/search-params';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { Invitation } from '../../domain/entities/invitation.entity';
import {
  InvitationRepositoryPort,
  InvitationSearchParams,
  InvitedAddress,
} from '../../domain/ports/invitation-repository.port';
import { InvitationMapper } from '../mappers/invitation.mapper';
import { VISIBLE_FIRST_NAME, VISIBLE_LAST_NAME } from '../mappers/visible-identity';
import { lockPerson } from '../persistence/identity-prisma.service';

/**
 * `invitations` carries no `organizationId` — it hangs off `app_users` — so the
 * automatic tenant filter does not reach it (see docs/09-multi-tenant.md). Every
 * lookup here therefore goes through a token nobody can guess, an id already
 * resolved within the tenant, or — for the list — an **explicit** clause on the
 * owning user's organization. That clause is not optional and not defaulted:
 * `InvitationSearchParams.organizationId` is required, so a caller cannot forget
 * it and quietly list another tenant's invitations.
 */
/**
 * How long a wrong-code count (#126) outlives its last use: the longer of its
 * window and the reset interval — `INVITATION_CODE.perAddressWindowMs` and
 * `resetIntervalMs`, both a day. A spec keeps the three in step.
 */
export const CODE_COUNT_KEPT_MS = 24 * 3_600_000;

@Injectable()
export class InvitationRepository implements InvitationRepositoryPort {
  constructor(
    @Inject(TENANT_PRISMA)
    private readonly prisma: TenantPrismaClient,
  ) {}

  async findById(id: string): Promise<Invitation | null> {
    const row = await this.prisma.invitation.findUnique({ where: { id } });
    return row ? InvitationMapper.toDomain(row) : null;
  }

  async findByTokenHash(tokenHash: string): Promise<Invitation | null> {
    const row = await this.prisma.invitation.findUnique({ where: { tokenHash } });
    return row ? InvitationMapper.toDomain(row) : null;
  }

  async search(params: InvitationSearchParams): Promise<SearchResult<Invitation>> {
    const { skip, take, page } = getPrismaPagination(params);
    const search = params.search?.trim();
    // Searched on what the company may see (visibleIdentity) — the name it
    // typed for a person not yet joined, never theirs — in SQL, which names
    // the company itself.
    const matching = search ? await this.accountsNamed(params.organizationId, search) : undefined;
    const where = buildWhere(params, matching);

    const [rows, total] = await Promise.all([
      this.prisma.invitation.findMany({
        where,
        // Both relations in the join: the invitee, whose name the screen lists,
        // and the admin who sent it. `invitedBy` became a real relation on
        // 2 September — it used to be a bare id resolved by a second query.
        include: { user: { include: { person: true } }, invitedBy: { include: { person: true } } },
        // Pending first, then expired, then accepted — the default the screen
        // asks for, done in SQL rather than after the fact, so page 2 is not a
        // different sort from page 1.
        //
        // Accepted rows are the only ones with a date in `acceptedAt`, so nulls
        // first separates "still open or missed" from "done". Within the nulls,
        // the furthest expiry comes first, which puts everything still live
        // above everything already lapsed.
        orderBy: [{ acceptedAt: { sort: 'asc', nulls: 'first' } }, { expiresAt: 'desc' }, { id: 'asc' }],
        skip,
        take,
      }),
      this.prisma.invitation.count({ where }),
    ]);

    return {
      items: rows.map((row) => InvitationMapper.toDomain(row)),
      total,
      page,
      limit: take ?? total,
    };
  }

  async save(invitation: Invitation): Promise<Invitation> {
    const data = InvitationMapper.toPersistence(invitation);
    const row = await this.prisma.invitation.upsert({
      where: { id: invitation.id },
      create: data,
      update: data,
    });
    return InvitationMapper.toDomain(row);
  }

  /** The company's accounts whose visible name, or address, contains `search`. */
  private async accountsNamed(organizationId: string, search: string): Promise<string[]> {
    const pattern = `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT u."id"::text AS "id"
      FROM "identity"."app_users" u JOIN "identity"."people" p ON p."id" = u."person_id"
      WHERE u."organization_id" = ${organizationId}::uuid
        AND (${VISIBLE_FIRST_NAME} ILIKE ${pattern} OR ${VISIBLE_LAST_NAME} ILIKE ${pattern} OR p."email"::text ILIKE ${pattern})`;
    return rows.map((row) => row.id);
  }

  async revokeOutstandingFor(userId: string, at: Date = new Date(), except?: string): Promise<number> {
    // Expired, not accepted, and the row is kept: it is the audit trail of who
    // invited whom and when. Marking it accepted would make it unusable too —
    // but it would also tell the invitations screen that somebody joined, which
    // is the one thing that screen exists to answer.
    const { count } = await this.prisma.invitation.updateMany({
      where: { userId, acceptedAt: null, expiresAt: { gt: at }, ...(except ? { id: { not: except } } : {}) },
      data: { expiresAt: at },
    });
    return count;
  }

  async acceptWithPassword(
    invitationId: string,
    tokenHash: string,
    userId: string,
    passwordHash: string,
    at: Date,
    codeHash: string,
    chosen: { firstName?: string; lastName?: string } = {},
  ): Promise<boolean> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        // The person's row first — the order of a rename and of a deletion
        // (person, then accounts and what hangs off them): taken the other
        // way round, an acceptance and a deletion could wait on each other.
        const located = await tx.user.findUnique({ where: { id: userId }, select: { personId: true } });
        if (!located) {
          return false;
        }
        await lockPerson(located.personId, tx);
        // Read under the lock: a rename by the company lands before, and is kept.
        const owner = await tx.user.findUniqueOrThrow({
          where: { id: userId },
          select: { personId: true, invitedFirstName: true, invitedLastName: true, invitedLocale: true },
        });
        // The condition is the check: a cancellation, a resend (a new token),
        // or a second acceptance that got there first leaves nothing to
        // match, and nothing is written.
        const { count } = await tx.invitation.updateMany({
          // The code too: still the one checked, still good — spent with the link.
          where: { id: invitationId, tokenHash, userId, acceptedAt: null, expiresAt: { gt: at }, codeHash, codeExpiresAt: { gt: at } },
          data: { acceptedAt: at, codeHash: null, codeExpiresAt: null },
        });
        if (count !== 1) {
          return false;
        }
        // The account still active at that instant — a deactivation waits for
        // this write or is seen by it — and joined now: until this, it was an
        // invitation, usable by nobody. One deactivated meanwhile takes no
        // password, opens no session, and the link is not spent.
        const account = await tx.user.updateMany({ where: { id: userId, active: true }, data: { joinedAt: at } });
        // Then the password, which is the person's (PR 2a) — and only if they
        // have none: an acceptance never replaces a password already chosen.
        const activated =
          account.count === 1
            ? await tx.person.updateMany({
                where: { accounts: { some: { id: userId, active: true } }, passwordHash: null },
                // A new person takes the name they confirmed or corrected
                // (#132); what they left out, the name they were invited
                // under, as the company last set it.
                data: {
                  passwordHash,
                  lastLoginAt: at,
                  ...(owner.invitedFirstName !== null
                    ? {
                        firstName: owner.invitedFirstName,
                        lastName: owner.invitedLastName ?? '',
                        ...(owner.invitedLocale ? { locale: owner.invitedLocale } : {}),
                      }
                    : {}),
                  ...(chosen.firstName ? { firstName: chosen.firstName } : {}),
                  ...(chosen.lastName ? { lastName: chosen.lastName } : {}),
                },
              })
            : account;
        if (activated.count !== 1) {
          throw new NotAccepted();
        }
        return true;
      });
    } catch (error) {
      if (error instanceof NotAccepted) {
        return false;
      }
      throw error;
    }
  }

  async joinWithExistingAccount(
    invitationId: string,
    tokenHash: string,
    userId: string,
    at: Date,
    codeHash: string,
  ): Promise<boolean> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        // As the acceptance with a new password: the person's row first.
        const owner = await tx.user.findUnique({ where: { id: userId }, select: { personId: true } });
        if (!owner) {
          return false;
        }
        await lockPerson(owner.personId, tx);
        const { count } = await tx.invitation.updateMany({
          // The code too: still the one checked, still good — spent with the link.
          where: { id: invitationId, tokenHash, userId, acceptedAt: null, expiresAt: { gt: at }, codeHash, codeExpiresAt: { gt: at } },
          data: { acceptedAt: at, codeHash: null, codeExpiresAt: null },
        });
        if (count !== 1) {
          return false;
        }
        // Joined now, still active — and the account this sign-in opens next.
        const joined = await tx.user.updateMany({
          where: { id: userId, active: true, joinedAt: null },
          data: { joinedAt: at, lastUsedAt: at },
        });
        if (joined.count !== 1) {
          throw new NotAccepted();
        }
        return true;
      });
    } catch (error) {
      if (error instanceof NotAccepted) {
        return false;
      }
      throw error;
    }
  }

  async issueCode(
    invitationId: string,
    tokenHash: string,
    codeHash: string,
    at: Date,
    limits: { perHour: number; perInvitation: number; ttlMs: number },
  ): Promise<boolean> {
    const row = await this.prisma.invitation.findUnique({
      where: { id: invitationId },
      select: { codesSent: true, codeSentAt: true },
    });
    if (!row) {
      return false;
    }
    const recent = row.codeSentAt.filter((sent) => sent.getTime() > at.getTime() - 3_600_000);
    if (recent.length >= limits.perHour || row.codesSent >= limits.perInvitation) {
      return false;
    }
    // Conditional on the count read: two requests at once send one code.
    const { count } = await this.prisma.invitation.updateMany({
      // The link it was asked through, still the row's: one resent meanwhile gets no code.
      where: { id: invitationId, tokenHash, codesSent: row.codesSent, acceptedAt: null, expiresAt: { gt: at } },
      data: {
        codeHash,
        codeExpiresAt: new Date(at.getTime() + limits.ttlMs),
        codeAttempts: 0,
        codesSent: row.codesSent + 1,
        codeSentAt: [...recent, at],
      },
    });
    return count === 1;
  }

  async spendCodeTry(invitationId: string, at: Date, maxAttempts: number): Promise<string | null> {
    const row = await this.prisma.invitation.findUnique({ where: { id: invitationId }, select: { codeHash: true } });
    if (!row?.codeHash) {
      return null;
    }
    // The try taken before the comparison, on this very code: tries made at
    // once are counted one by one, and none goes past the limit.
    const { count } = await this.prisma.invitation.updateMany({
      where: { id: invitationId, codeHash: row.codeHash, codeExpiresAt: { gt: at }, codeAttempts: { lt: maxAttempts } },
      data: { codeAttempts: { increment: 1 } },
    });
    return count === 1 ? row.codeHash : null;
  }

  async giveBackCodeTry(invitationId: string, codeHash: string): Promise<void> {
    await this.prisma.invitation.updateMany({
      where: { id: invitationId, codeHash, codeAttempts: { gt: 0 } },
      data: { codeAttempts: { decrement: 1 } },
    });
  }

  async spendAddressCodeTry(address: InvitedAddress, at: Date, limits: { max: number; windowMs: number }): Promise<boolean> {
    const cut = new Date(at.getTime() - limits.windowMs);
    // One statement decides and counts, a new address included. Raw SQL that
    // names the company: the row is the inviting company's, and tied to no
    // account, so that deleting one starts nothing over (docs/09).
    const rows = await this.prisma.$queryRaw<{ addressKey: string }[]>`
      INSERT INTO "identity"."invitation_code_failures" ("organization_id", "address_key", "failures", "since")
      VALUES (${address.organizationId}::uuid, ${address.key}, 1, ${at})
      ON CONFLICT ("organization_id", "address_key") DO UPDATE
      SET "failures" = CASE WHEN "invitation_code_failures"."since" IS NULL OR "invitation_code_failures"."since" < ${cut} THEN 1 ELSE "invitation_code_failures"."failures" + 1 END,
          "since" = CASE WHEN "invitation_code_failures"."since" IS NULL OR "invitation_code_failures"."since" < ${cut} THEN ${at} ELSE "invitation_code_failures"."since" END
      WHERE "invitation_code_failures"."since" IS NULL OR "invitation_code_failures"."since" < ${cut} OR "invitation_code_failures"."failures" < ${limits.max}
      RETURNING "address_key" AS "addressKey"`;
    return rows.length === 1;
  }

  async giveBackAddressCodeTry(address: InvitedAddress): Promise<void> {
    await this.prisma.$executeRaw`
      UPDATE "identity"."invitation_code_failures" SET "failures" = GREATEST("failures" - 1, 0)
      WHERE "organization_id" = ${address.organizationId}::uuid AND "address_key" = ${address.key}`;
  }

  async resetAddressCodeTries(address: InvitedAddress, at: Date, minIntervalMs: number): Promise<boolean> {
    const cut = new Date(at.getTime() - minIntervalMs);
    // An address with nothing counted yet is marked reset too: the next reset
    // within the day is refused all the same.
    const count = await this.prisma.$executeRaw`
      INSERT INTO "identity"."invitation_code_failures" ("organization_id", "address_key", "failures", "since", "last_reset_at")
      VALUES (${address.organizationId}::uuid, ${address.key}, 0, NULL, ${at})
      ON CONFLICT ("organization_id", "address_key") DO UPDATE SET "failures" = 0, "since" = NULL, "last_reset_at" = ${at}
      WHERE "invitation_code_failures"."last_reset_at" IS NULL OR "invitation_code_failures"."last_reset_at" < ${cut}`;
    return count === 1;
  }

  async reissue(
    invitationId: string,
    tokenHash: string,
    expiresAt: Date,
    at: Date,
    perHour: number,
  ): Promise<'reissued' | 'not-pending' | 'too-many'> {
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.invitation.findUnique({ where: { id: invitationId }, select: { reissuedAt: true } });
      if (!before) {
        return 'not-pending';
      }
      // Only the last hour's resends are kept: the count needs no more, and
      // the column does not grow with every resend there ever was.
      const lastHour = before.reissuedAt.filter((sent) => sent.getTime() > at.getTime() - 3_600_000);
      if (lastHour.length >= perHour) {
        return 'too-many';
      }
      const { count } = await tx.invitation.updateMany({
        // On the resends read: one written meanwhile makes this match nothing.
        where: { id: invitationId, acceptedAt: null, expiresAt: { gt: at }, reissuedAt: { equals: before.reissuedAt } },
        // A new link, and no code yet: the one sent for the old link is void,
        // and the code's own limits start over — the address's do not.
        data: {
          tokenHash,
          expiresAt,
          codeHash: null,
          codeExpiresAt: null,
          codeAttempts: 0,
          codesSent: 0,
          codeSentAt: [],
          reissuedAt: [...lastHour, at],
        },
      });
      if (count !== 1) {
        const still = await tx.invitation.findUnique({ where: { id: invitationId }, select: { acceptedAt: true, expiresAt: true } });
        return still && still.acceptedAt === null && still.expiresAt > at ? 'too-many' : 'not-pending';
      }
      // Any other link still out for the same person closes in the same
      // transaction: never two live links, not even for an instant.
      const { userId } = await tx.invitation.findUniqueOrThrow({ where: { id: invitationId }, select: { userId: true } });
      await tx.invitation.updateMany({
        where: { userId, id: { not: invitationId }, acceptedAt: null, expiresAt: { gt: at } },
        data: { expiresAt: at },
      });
      return 'reissued';
    });
  }


  async deleteExpired(): Promise<number> {
    // The clock read here, never given: the cut-off cannot be moved forward.
    const before = new Date();
    const { count } = await this.prisma.invitation.deleteMany({
      where: { expiresAt: { lt: before } },
    });
    // The wrong-code counts (#126) whose window and last reset are both over a
    // day old: they no longer weigh on anything, and an address is not kept
    // longer than it counts. Every company's at once — a sweep, which names
    // none and reads nothing back.
    const cut = new Date(before.getTime() - CODE_COUNT_KEPT_MS);
    await this.prisma.$executeRaw`
      DELETE FROM "identity"."invitation_code_failures"
      WHERE ("since" IS NULL OR "since" < ${cut}) AND ("last_reset_at" IS NULL OR "last_reset_at" < ${cut})`;
    return count;
  }
}

/**
 * The `where` clause, status included.
 *
 * The status is derived rather than stored, so filtering on it means saying the
 * same rule in SQL that `invitationStatusOf` says in TypeScript. The two are
 * kept side by side here on purpose — a third spelling of "still usable" is how
 * a list stops matching the badge it draws.
 */
function buildWhere(params: InvitationSearchParams, matching?: string[]): Prisma.InvitationWhereInput {
  const now = new Date();

  const status: Prisma.InvitationWhereInput =
    params.status === InvitationStatus.ACCEPTED
      ? { acceptedAt: { not: null } }
      : params.status === InvitationStatus.PENDING
        ? { acceptedAt: null, expiresAt: { gt: now } }
        : params.status === InvitationStatus.EXPIRED
          ? { acceptedAt: null, expiresAt: { lte: now } }
          : {};

  return {
    // The tenant clause, spelled out — see the class comment.
    user: {
      organizationId: params.organizationId,
      // The accounts whose visible name or address matched (accountsNamed).
      ...(matching ? { id: { in: matching } } : {}),
    },
    ...status,
  };
}

/** Rolls the acceptance back: the account was no longer active. */
class NotAccepted extends Error {}
