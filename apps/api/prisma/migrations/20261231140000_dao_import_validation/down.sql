DROP INDEX "public"."uq_dao_imports_organization_id_validate_request_id";
ALTER TABLE "public"."dao_imports" DROP CONSTRAINT "ck_dao_imports_validate_digest";
ALTER TABLE "public"."dao_imports" DROP CONSTRAINT "ck_dao_imports_validate_key";
ALTER TABLE "public"."dao_imports" DROP CONSTRAINT "ck_dao_imports_version";
ALTER TABLE "public"."dao_imports" DROP COLUMN "validate_digest", DROP COLUMN "validate_request_id", DROP COLUMN "version";
