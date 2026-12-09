DELETE FROM "public"."dao_imports" WHERE "status" = 'uploading';
ALTER TABLE "public"."dao_imports" DROP CONSTRAINT "ck_dao_imports_status";
ALTER TABLE "public"."dao_imports" ADD CONSTRAINT "ck_dao_imports_status"
    CHECK ("status" IN ('reading', 'ready', 'failed'));
