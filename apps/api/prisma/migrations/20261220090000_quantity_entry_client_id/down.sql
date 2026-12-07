-- By hand only: Prisma never runs this file. Undoes migration.sql.
DROP INDEX IF EXISTS "public"."uq_quantity_entries_organization_id_client_id";
ALTER TABLE "public"."quantity_entries" DROP COLUMN IF EXISTS "request_digest";
ALTER TABLE "public"."quantity_entries" DROP COLUMN IF EXISTS "client_id";
