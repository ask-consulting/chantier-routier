-- A Word document counts its text in parts of about 3 000 characters, cut between paragraphs, as a PDF counts its pages (docs/29, PR 4b)
ALTER TABLE "public"."dao_import_files" DROP CONSTRAINT "ck_dao_import_files_pages";
ALTER TABLE "public"."dao_import_files" ADD CONSTRAINT "ck_dao_import_files_pages" CHECK ("pages" IS NULL OR ("kind" IN ('pdf', 'docx') AND "pages" BETWEEN 1 AND 600));

-- And a draft fails when its Word document cannot be read
ALTER TABLE "public"."dao_imports" DROP CONSTRAINT "ck_dao_imports_failure_key";
ALTER TABLE "public"."dao_imports" ADD CONSTRAINT "ck_dao_imports_failure_key" CHECK ("failure" IS NULL OR "failure" IN (
    'daoImport.failures.tooManyPages', 'daoImport.failures.unreadablePdf', 'daoImport.failures.unreadableDocx', 'daoImport.failures.encryptedPdf',
    'daoImport.failures.unreadableXlsx', 'daoImport.failures.costCap', 'daoImport.failures.aiDisabled',
    'daoImport.failures.providerError', 'daoImport.failures.invalidAnswer'
));
