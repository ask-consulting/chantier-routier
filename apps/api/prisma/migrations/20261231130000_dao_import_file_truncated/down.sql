-- The drafts failed on a scanned PDF are dropped first: their reason is then no code the table takes
DELETE FROM "public"."dao_imports" WHERE "failure" = 'daoImport.failures.scannedPdf';
ALTER TABLE "public"."dao_imports" DROP CONSTRAINT "ck_dao_imports_failure_key";
ALTER TABLE "public"."dao_imports" ADD CONSTRAINT "ck_dao_imports_failure_key" CHECK ("failure" IS NULL OR "failure" IN (
    'daoImport.failures.tooManyPages', 'daoImport.failures.unreadablePdf', 'daoImport.failures.unreadableDocx', 'daoImport.failures.unreadableDoc',
    'daoImport.failures.encryptedPdf', 'daoImport.failures.unreadableXlsx', 'daoImport.failures.costCap', 'daoImport.failures.aiDisabled',
    'daoImport.failures.providerError', 'daoImport.failures.invalidAnswer'
));
ALTER TABLE "dao_import_files" DROP COLUMN "truncated";
