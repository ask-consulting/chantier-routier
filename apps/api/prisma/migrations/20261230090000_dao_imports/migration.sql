-- A tender file read into a draft (docs/29): read in the background, then
-- corrected and validated by a person. This table is also the queue: the rows
-- `reading`, taken one at a time under a lease (`lease_until`).
CREATE TABLE "public"."dao_imports" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    -- Who sent it, and their name kept: an account may go.
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'reading',
    -- A key of DAO_IMPORT_FAILURES (@chantia/shared), never the provider's words.
    "failure" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lease_until" TIMESTAMP(3),
    "lot" TEXT,
    -- What daoProposalOf kept, never the AI's answer as it came.
    "proposal" JSONB,
    "prompt_version" INTEGER,
    "models" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "cost_micro_usd" BIGINT NOT NULL DEFAULT 0,
    "input_tokens" INTEGER NOT NULL DEFAULT 0,
    "output_tokens" INTEGER NOT NULL DEFAULT 0,
    "worksite_id" UUID,
    "validated_by_id" UUID,
    "validated_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pk_dao_imports" PRIMARY KEY ("id"),
    CONSTRAINT "ck_dao_imports_status" CHECK ("status" IN ('reading', 'ready', 'failed')),
    -- A reason exactly when it failed.
    CONSTRAINT "ck_dao_imports_failure" CHECK (("status" = 'failed') = ("failure" IS NOT NULL)),
    CONSTRAINT "ck_dao_imports_attempts" CHECK ("attempts" >= 0),
    CONSTRAINT "ck_dao_imports_cost" CHECK ("cost_micro_usd" >= 0 AND "input_tokens" >= 0 AND "output_tokens" >= 0),
    -- Validated: a ready draft, its worksite, who and when, all four together.
    CONSTRAINT "ck_dao_imports_validated" CHECK (
        ("validated_at" IS NULL AND "validated_by_id" IS NULL AND "worksite_id" IS NULL)
        OR ("validated_at" IS NOT NULL AND "worksite_id" IS NOT NULL AND "status" = 'ready')
    )
);

CREATE INDEX "ix_dao_imports_organization_id_created_at" ON "public"."dao_imports"("organization_id", "created_at");
CREATE INDEX "ix_dao_imports_worksite_id" ON "public"."dao_imports"("worksite_id");
-- What a draft's file names: a draft of its own company.
CREATE UNIQUE INDEX "uq_dao_imports_id_organization_id" ON "public"."dao_imports"("id", "organization_id");

-- Restrict: a validated draft keeps its worksite, which is soft-deleted, never removed.
ALTER TABLE "public"."dao_imports" ADD CONSTRAINT "fk_dao_imports_worksites"
    FOREIGN KEY ("worksite_id") REFERENCES "public"."worksites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A file of a draft, apart from "files", whose every row has a worksite. At
-- validation its storage key moves to a "files" row of the worksite made.
CREATE TABLE "public"."dao_import_files" (
    "id" UUID NOT NULL,
    "dao_import_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "storage_key" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "original_name" TEXT NOT NULL,
    "pages" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pk_dao_import_files" PRIMARY KEY ("id"),
    CONSTRAINT "ck_dao_import_files_kind" CHECK ("kind" IN ('pdf', 'xlsx')),
    CONSTRAINT "ck_dao_import_files_size" CHECK ("size" > 0),
    CONSTRAINT "ck_dao_import_files_pages" CHECK ("pages" IS NULL OR ("kind" = 'pdf' AND "pages" BETWEEN 1 AND 600)),
    CONSTRAINT "ck_dao_import_files_original_name" CHECK (char_length("original_name") BETWEEN 1 AND 255)
);

CREATE UNIQUE INDEX "uq_dao_import_files_storage_key" ON "public"."dao_import_files"("storage_key");
CREATE INDEX "ix_dao_import_files_dao_import_id_organization_id" ON "public"."dao_import_files"("dao_import_id", "organization_id");
CREATE INDEX "ix_dao_import_files_organization_id" ON "public"."dao_import_files"("organization_id");

-- The company of a file is its draft's, never another.
ALTER TABLE "public"."dao_import_files" ADD CONSTRAINT "fk_dao_import_files_dao_imports"
    FOREIGN KEY ("dao_import_id", "organization_id") REFERENCES "public"."dao_imports"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- What the AI cost a company on a day, in millionths of a dollar: the daily cap's count.
CREATE TABLE "public"."ai_usage_days" (
    "organization_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "cost_micro_usd" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "pk_ai_usage_days" PRIMARY KEY ("organization_id", "day"),
    CONSTRAINT "ck_ai_usage_days_cost" CHECK ("cost_micro_usd" >= 0)
);
