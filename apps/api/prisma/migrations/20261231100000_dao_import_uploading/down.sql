-- Development only. Elsewhere, first delete the objects under org/*/dao/ that the rows below name, or they are left with no row.
DELETE FROM "public"."dao_imports" WHERE "id" IN (SELECT "dao_import_id" FROM "public"."dao_import_files" WHERE "storage_key" LIKE 'org/%');
ALTER TABLE "public"."dao_import_files" DROP CONSTRAINT "ck_dao_import_files_storage_key";
ALTER TABLE "public"."dao_import_files" ADD CONSTRAINT "ck_dao_import_files_storage_key" CHECK ("storage_key" = "organization_id"::text || '/' || "dao_import_id"::text || '/' || "id"::text);
DELETE FROM "public"."dao_imports" WHERE "id" IN (SELECT "dao_import_id" FROM "public"."dao_import_files" WHERE "kind" = 'docx');
ALTER TABLE "public"."dao_import_files" DROP CONSTRAINT "ck_dao_import_files_kind";
ALTER TABLE "public"."dao_import_files" ADD CONSTRAINT "ck_dao_import_files_kind" CHECK (
    ("kind" = 'pdf' AND "content_type" = 'application/pdf' AND "size" BETWEEN 1 AND 23068672)
    OR ("kind" = 'xlsx' AND "content_type" = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' AND "size" BETWEEN 1 AND 2097152)
);
DELETE FROM "public"."dao_imports" WHERE "status" = 'uploading';
ALTER TABLE "public"."dao_imports" DROP CONSTRAINT "ck_dao_imports_status";
ALTER TABLE "public"."dao_imports" ADD CONSTRAINT "ck_dao_imports_status"
    CHECK ("status" IN ('reading', 'ready', 'failed'));
