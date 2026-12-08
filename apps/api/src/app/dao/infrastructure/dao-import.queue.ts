import { Injectable } from '@nestjs/common';
import { DAO_IMPORT_FAILURES, DAO_IMPORT_LIMITS } from '@chantia/shared';
import { PrismaService } from '@shared/prisma/prisma.service';
import type { DaoImportQueue } from '../domain/dao-import.port';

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

  async claim(): Promise<{ id: string; organizationId: string } | null> {
    const rows = await this.prisma.$queryRaw<{ id: string; organization_id: string }[]>`
      UPDATE "public"."dao_imports" SET "lease_until" = now() + ${LEASE}::interval, "attempts" = "attempts" + 1
      WHERE "id" = (
        SELECT "id" FROM "public"."dao_imports"
        WHERE "status" = 'reading' AND ("lease_until" IS NULL OR "lease_until" < now()) AND "attempts" < ${DAO_IMPORT_LIMITS.attempts}
        ORDER BY "created_at" FOR UPDATE SKIP LOCKED LIMIT 1
      )
      RETURNING "id", "organization_id"`;
    const [row] = rows;
    return row ? { id: row.id, organizationId: row.organization_id } : null;
  }

  async expire(): Promise<number> {
    return this.prisma.$executeRaw`
      UPDATE "public"."dao_imports" SET "status" = 'failed', "failure" = ${DAO_IMPORT_FAILURES.providerError}, "lease_until" = NULL
      WHERE "status" = 'reading' AND "attempts" >= ${DAO_IMPORT_LIMITS.attempts} AND "lease_until" < now()`;
  }
}
