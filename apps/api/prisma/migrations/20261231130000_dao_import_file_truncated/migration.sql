-- A draft's file whose text was cut at a bound when it was read: the screen says some lines may be missing.
ALTER TABLE "dao_import_files" ADD COLUMN "truncated" BOOLEAN NOT NULL DEFAULT false;


-- And a draft fails when its PDF has no text, as a scan
ALTER TABLE "public"."dao_imports" DROP CONSTRAINT "ck_dao_imports_failure_key";
ALTER TABLE "public"."dao_imports" ADD CONSTRAINT "ck_dao_imports_failure_key" CHECK ("failure" IS NULL OR "failure" IN (
    'daoImport.failures.tooManyPages', 'daoImport.failures.unreadablePdf', 'daoImport.failures.unreadableDocx', 'daoImport.failures.unreadableDoc',
    'daoImport.failures.encryptedPdf', 'daoImport.failures.scannedPdf', 'daoImport.failures.unreadableXlsx', 'daoImport.failures.costCap',
    'daoImport.failures.aiDisabled', 'daoImport.failures.providerError', 'daoImport.failures.invalidAnswer'
));
