-- The drafts holding a .doc, or failed on one, are dropped first: their files are then no kind the table takes
DELETE FROM "public"."dao_imports" WHERE "failure" = 'daoImport.failures.unreadableDoc' OR "id" IN (SELECT "dao_import_id" FROM "public"."dao_import_files" WHERE "kind" = 'doc');
ALTER TABLE "public"."dao_imports" DROP CONSTRAINT "ck_dao_imports_failure_key";
ALTER TABLE "public"."dao_imports" ADD CONSTRAINT "ck_dao_imports_failure_key" CHECK ("failure" IS NULL OR "failure" IN (
    'daoImport.failures.tooManyPages', 'daoImport.failures.unreadablePdf', 'daoImport.failures.unreadableDocx', 'daoImport.failures.encryptedPdf',
    'daoImport.failures.unreadableXlsx', 'daoImport.failures.costCap', 'daoImport.failures.aiDisabled',
    'daoImport.failures.providerError', 'daoImport.failures.invalidAnswer'
));
ALTER TABLE "public"."dao_import_files" DROP CONSTRAINT "ck_dao_import_files_pages";
ALTER TABLE "public"."dao_import_files" ADD CONSTRAINT "ck_dao_import_files_pages" CHECK ("pages" IS NULL OR ("kind" IN ('pdf', 'docx') AND "pages" BETWEEN 1 AND 600));
ALTER TABLE "public"."dao_import_files" DROP CONSTRAINT "ck_dao_import_files_kind";
ALTER TABLE "public"."dao_import_files" ADD CONSTRAINT "ck_dao_import_files_kind" CHECK (
    ("kind" = 'pdf' AND "content_type" = 'application/pdf' AND "size" BETWEEN 1 AND 23068672)
    OR ("kind" = 'docx' AND "content_type" = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' AND "size" BETWEEN 1 AND 23068672)
    OR ("kind" = 'xlsx' AND "content_type" = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' AND "size" BETWEEN 1 AND 2097152)
);
