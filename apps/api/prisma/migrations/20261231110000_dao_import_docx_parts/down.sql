-- A draft failed on its Word document is dropped, and a Word document's parts counted are forgotten: its file stays, read again if asked
DELETE FROM "public"."dao_imports" WHERE "failure" = 'daoImport.failures.unreadableDocx';
ALTER TABLE "public"."dao_imports" DROP CONSTRAINT "ck_dao_imports_failure_key";
ALTER TABLE "public"."dao_imports" ADD CONSTRAINT "ck_dao_imports_failure_key" CHECK ("failure" IS NULL OR "failure" IN (
    'daoImport.failures.tooManyPages', 'daoImport.failures.unreadablePdf', 'daoImport.failures.encryptedPdf',
    'daoImport.failures.unreadableXlsx', 'daoImport.failures.costCap', 'daoImport.failures.aiDisabled',
    'daoImport.failures.providerError', 'daoImport.failures.invalidAnswer'
));
UPDATE "public"."dao_import_files" SET "pages" = NULL WHERE "kind" = 'docx';
ALTER TABLE "public"."dao_import_files" DROP CONSTRAINT "ck_dao_import_files_pages";
ALTER TABLE "public"."dao_import_files" ADD CONSTRAINT "ck_dao_import_files_pages" CHECK ("pages" IS NULL OR ("kind" = 'pdf' AND "pages" BETWEEN 1 AND 600));
