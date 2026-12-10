-- A draft's proposal is versioned, and its validation keyed by the screen, within its company
ALTER TABLE "public"."dao_imports"
    ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN "validate_request_id" UUID,
    ADD COLUMN "validate_digest" TEXT;

ALTER TABLE "public"."dao_imports" ADD CONSTRAINT "ck_dao_imports_version" CHECK ("version" >= 1);

-- The screen's key and the digest of its body together, and only on a validated draft
ALTER TABLE "public"."dao_imports" ADD CONSTRAINT "ck_dao_imports_validate_key" CHECK (
    ("validate_request_id" IS NULL AND "validate_digest" IS NULL)
    OR ("validate_request_id" IS NOT NULL AND "validate_digest" IS NOT NULL AND "worksite_id" IS NOT NULL)
);

-- A digest is a sha256 in hex
ALTER TABLE "public"."dao_imports" ADD CONSTRAINT "ck_dao_imports_validate_digest" CHECK ("validate_digest" IS NULL OR "validate_digest" ~ '^[0-9a-f]{64}$');

CREATE UNIQUE INDEX "uq_dao_imports_organization_id_validate_request_id" ON "public"."dao_imports"("organization_id", "validate_request_id");
