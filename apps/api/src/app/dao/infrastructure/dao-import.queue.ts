import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { DAO_IMPORT_FAILURES, DAO_IMPORT_LIMITS } from '@chantia/shared';
import { PrismaService } from '@shared/prisma/prisma.service';
import type { DaoImportQueue } from '../domain/dao-import.port';

/** Past the longest a sending may last, with room: a draft still `uploading` was left. Never one that may still be sent. */
export const ABANDONED_AFTER_MS = DAO_IMPORT_LIMITS.uploadMaxMs + 45 * 60_000;

/** How long a reading holds its draft: past it, the server is taken as gone, and another takes it again. */
const LEASE = '10 minutes';

/**
 * The table is the line (docs/29): `SKIP LOCKED`, so two instances never take
 * the same draft. The plain client, on purpose: the one read across every
 * company — ids only, never a draft's content.
 */
@Injectable()
export class PrismaDaoImportQueue implements DaoImportQueue {
  constructor(private readonly prisma: PrismaService) {}

  async claim(): Promise<{ id: string; organizationId: string; lease: string } | null> {
    // A company's turn: none while one of its drafts is read, and the one taken longest ago first — a line of ten never holds another back.
    // One taking at a time, all instances: the lock is had once the last taking committed, and the
    // UPDATE, a statement of its own, then sees that lease — never two drafts of one company read at once.
    const rows = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('dao_imports.claim'))`;
      return tx.$queryRaw<{ id: string; organization_id: string; lease_id: string }[]>`
      UPDATE "public"."dao_imports"
      SET "lease_until" = now() + ${LEASE}::interval, "lease_id" = gen_random_uuid(), "claimed_at" = now(), "attempts" = "attempts" + 1
      WHERE "id" = (
        SELECT d."id" FROM "public"."dao_imports" d
        WHERE d."status" = 'reading' AND (d."lease_until" IS NULL OR d."lease_until" < now()) AND d."attempts" < ${DAO_IMPORT_LIMITS.attempts}
          AND NOT EXISTS (
            SELECT 1 FROM "public"."dao_imports" o
            WHERE o."organization_id" = d."organization_id" AND o."status" = 'reading' AND o."lease_until" >= now()
          )
        ORDER BY (SELECT max(o."claimed_at") FROM "public"."dao_imports" o WHERE o."organization_id" = d."organization_id") ASC NULLS FIRST, d."queued_at"
        FOR UPDATE OF d SKIP LOCKED LIMIT 1
      )
      RETURNING "id", "organization_id", "lease_id"`;
      // Read committed, said: the UPDATE's own snapshot, taken once the lock is had, sees the last lease.
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
    const [row] = rows;
    return row ? { id: row.id, organizationId: row.organization_id, lease: row.lease_id } : null;
  }

  async expire(): Promise<number> {
    return this.prisma.$executeRaw`
      UPDATE "public"."dao_imports" SET "status" = 'failed', "failure" = ${DAO_IMPORT_FAILURES.providerError}, "lease_until" = NULL
      WHERE "status" = 'reading' AND "attempts" >= ${DAO_IMPORT_LIMITS.attempts} AND "lease_until" < now()`;
  }

  async abandoned(after?: string, limit = 500): Promise<{ id: string; storageKeys: string[] }[]> {
    const rows = await this.prisma.daoImport.findMany({
      where: { status: 'uploading', createdAt: { lt: new Date(Date.now() - ABANDONED_AFTER_MS) }, ...(after ? { id: { gt: after } } : {}) },
      select: { id: true, files: { select: { storageKey: true } } },
      orderBy: { id: 'asc' },
      take: limit,
    });
    return rows.map(({ id, files }) => ({ id, storageKeys: files.map(({ storageKey }) => storageKey) }));
  }

  async drop(id: string): Promise<void> {
    await this.prisma.daoImport.deleteMany({ where: { id, status: 'uploading' } });
  }
}
