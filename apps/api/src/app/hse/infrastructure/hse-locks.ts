import { Prisma } from '@prisma/client';
import type { TenantPrismaClient, TenantTransaction } from '@shared/prisma/tenant-prisma.client';

/**
 * The workers assigned to the worksite as it is read — not deleted — the one
 * source of whom a report or a talk may name: the team route lists it, the
 * writing checks against it. `only`: those of these ids. `hold`: the assignments
 * read under `FOR KEY SHARE`, until the transaction ends — a team change waits
 * for the writing, never races it. Raw SQL escapes the tenant filter: the
 * company is named.
 */
export async function assignedWorkers(
  client: TenantTransaction | TenantPrismaClient,
  organizationId: string,
  worksiteId: string,
  only: readonly string[] | null,
  hold: boolean,
): Promise<{ worker_id: string; name: string; qualification: string | null }[]> {
  return client.$queryRaw<{ worker_id: string; name: string; qualification: string | null }[]>`
    SELECT ww."worker_id", w."name", w."qualification" FROM "public"."worksite_workers" ww
    JOIN "public"."workers" w ON w."id" = ww."worker_id" AND w."organization_id" = ww."organization_id" AND w."deleted_at" IS NULL
    WHERE ww."organization_id" = ${organizationId}::uuid AND ww."worksite_id" = ${worksiteId}::uuid
      ${only === null ? Prisma.empty : Prisma.sql`AND ww."worker_id" = ANY(${[...only]}::uuid[])`}
    ${hold ? Prisma.sql`FOR KEY SHARE OF ww` : Prisma.empty}`;
}

/** Takes a report's row for the transaction: whether it is one of this company and worksite. Read it after, in a statement of its own. */
export async function lockReport(tx: TenantTransaction, organizationId: string, worksiteId: string, eventId: string): Promise<boolean> {
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "public"."hse_events"
    WHERE "id" = ${eventId}::uuid AND "organization_id" = ${organizationId}::uuid AND "worksite_id" = ${worksiteId}::uuid
    FOR UPDATE`;
  return locked.length > 0;
}

/** Whether every one of these workers is assigned to the worksite, held until the transaction ends (see `assignedWorkers`). */
export async function holdOnWorksite(tx: TenantTransaction, organizationId: string, worksiteId: string, workerIds: readonly string[]): Promise<boolean> {
  if (workerIds.length === 0) {
    return true;
  }
  const held = await assignedWorkers(tx, organizationId, worksiteId, workerIds, true);
  return new Set(held.map((row) => row.worker_id)).size === workerIds.length;
}

/**
 * The photos to attach, their files locked until the transaction ends: each a
 * `hse_photo` of this company and worksite, sent by `uploadedById`. Then, in a
 * statement of its own — it sees an attachment committed while it waited for
 * the lock — none attached anywhere, to a report or to a talk. False otherwise.
 */
export async function holdPhotos(tx: TenantTransaction, organizationId: string, worksiteId: string, uploadedById: string, photoIds: readonly string[]): Promise<boolean> {
  if (photoIds.length === 0) {
    return true;
  }
  const held = await tx.$queryRaw<{ id: string }[]>`
    SELECT f."id" FROM "public"."files" f
    WHERE f."organization_id" = ${organizationId}::uuid AND f."worksite_id" = ${worksiteId}::uuid
      AND f."kind" = 'hse_photo' AND f."uploaded_by_id" = ${uploadedById}::uuid
      AND f."id" = ANY(${[...photoIds]}::uuid[])
    FOR UPDATE OF f`;
  if (new Set(held.map((row) => row.id)).size !== photoIds.length) {
    return false;
  }
  const attached = await tx.$queryRaw<{ n: number }[]>`
    SELECT (SELECT count(*) FROM "public"."hse_event_photos" WHERE "file_id" = ANY(${[...photoIds]}::uuid[]))::int
         + (SELECT count(*) FROM "public"."safety_talks" WHERE "photo_file_id" = ANY(${[...photoIds]}::uuid[]))::int AS n`;
  return attached[0]!.n === 0;
}
