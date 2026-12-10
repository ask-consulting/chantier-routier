-- A draft takes a Word 97-2003 document (.doc) as a document, within the same 22 MiB (docs/29, PR 4c). Its key ends with its kind, .doc
ALTER TABLE "public"."dao_import_files" DROP CONSTRAINT "ck_dao_import_files_kind";
ALTER TABLE "public"."dao_import_files" ADD CONSTRAINT "ck_dao_import_files_kind" CHECK (
    ("kind" = 'pdf' AND "content_type" = 'application/pdf' AND "size" BETWEEN 1 AND 23068672)
    OR ("kind" = 'docx' AND "content_type" = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' AND "size" BETWEEN 1 AND 23068672)
    OR ("kind" = 'doc' AND "content_type" = 'application/msword' AND "size" BETWEEN 1 AND 23068672)
    OR ("kind" = 'xlsx' AND "content_type" = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' AND "size" BETWEEN 1 AND 2097152)
);

-- Its text counted in parts, as a .docx
ALTER TABLE "public"."dao_import_files" DROP CONSTRAINT "ck_dao_import_files_pages";
ALTER TABLE "public"."dao_import_files" ADD CONSTRAINT "ck_dao_import_files_pages" CHECK ("pages" IS NULL OR ("kind" IN ('pdf', 'docx', 'doc') AND "pages" BETWEEN 1 AND 600));

-- And a draft fails when its text cannot be read
ALTER TABLE "public"."dao_imports" DROP CONSTRAINT "ck_dao_imports_failure_key";
ALTER TABLE "public"."dao_imports" ADD CONSTRAINT "ck_dao_imports_failure_key" CHECK ("failure" IS NULL OR "failure" IN (
    'daoImport.failures.tooManyPages', 'daoImport.failures.unreadablePdf', 'daoImport.failures.unreadableDocx', 'daoImport.failures.unreadableDoc',
    'daoImport.failures.encryptedPdf', 'daoImport.failures.unreadableXlsx', 'daoImport.failures.costCap', 'daoImport.failures.aiDisabled',
    'daoImport.failures.providerError', 'daoImport.failures.invalidAnswer'
));
