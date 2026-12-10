-- A draft being sent (docs/29, PR 3d): its row is written before its first
-- file is put, and each file's row before its bytes, so no object in the
-- store is ever without a row naming it. A sending cut or crashed leaves
-- the row, which the daily purge takes, its bytes first. Never shown, never
-- read: the screen knows reading, ready and failed only.
ALTER TABLE "public"."dao_imports" DROP CONSTRAINT "ck_dao_imports_status";
ALTER TABLE "public"."dao_imports" ADD CONSTRAINT "ck_dao_imports_status"
    CHECK ("status" IN ('uploading', 'reading', 'ready', 'failed'));

-- A draft in line before the fair line came keeps its place: queued when it was sent, unless it was read again since.
UPDATE "public"."dao_imports" SET "queued_at" = "created_at" WHERE "read_agains" = 0 AND "status" <> 'uploading';

-- A Word document, as a PDF: up to 22 MiB (the PO, 2026-12-10). Its pages are counted for a PDF only.
ALTER TABLE "public"."dao_import_files" DROP CONSTRAINT "ck_dao_import_files_kind";
ALTER TABLE "public"."dao_import_files" ADD CONSTRAINT "ck_dao_import_files_kind" CHECK (
    ("kind" = 'pdf' AND "content_type" = 'application/pdf' AND "size" BETWEEN 1 AND 23068672)
    OR ("kind" = 'docx' AND "content_type" = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' AND "size" BETWEEN 1 AND 23068672)
    OR ("kind" = 'xlsx' AND "content_type" = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' AND "size" BETWEEN 1 AND 2097152)
);

-- Where a tender's file is kept (docs/29): org/<organization>/dao/<draft>/<file>.<kind>, three ids and its type, nothing the sender chose.
-- A draft sent before keeps its key, of the former form, exact as well, and only if sent before 2027: an object is never moved.
-- This branch goes with the 30-day purge of drafts (docs/29, PR 6), once no row of the former form is left.
ALTER TABLE "public"."dao_import_files" DROP CONSTRAINT "ck_dao_import_files_storage_key";
ALTER TABLE "public"."dao_import_files" ADD CONSTRAINT "ck_dao_import_files_storage_key" CHECK (
    "storage_key" = 'org/' || "organization_id"::text || '/dao/' || "dao_import_id"::text || '/' || "id"::text || '.' || "kind"
    OR ("storage_key" = "organization_id"::text || '/' || "dao_import_id"::text || '/' || "id"::text AND "created_at" < TIMESTAMP '2027-01-01 00:00:00')
);
