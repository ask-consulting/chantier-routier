-- A worksite's market sheet (docs/28, step 5): the clauses of the contract it
-- was won with, at most one per worksite. Rates in thousandths, the amount in
-- millimes, all whole numbers. The bounds are WORKSITE_CONTRACT_LIMITS in
-- @chantia/shared.
CREATE TABLE "public"."worksite_contracts" (
    "worksite_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "tender_number" TEXT,
    "lot" TEXT,
    "duration_days" INTEGER,
    "order_to_start_date" DATE,
    "vat_permille" INTEGER,
    "retention_permille" INTEGER,
    "performance_bond_permille" INTEGER,
    "penalty_per_day_divisor" INTEGER,
    "penalty_cap_permille" INTEGER,
    "warranty_months" INTEGER,
    "price_revision" BOOLEAN,
    -- Behind budget:read, never in the facts' read.
    "amount_excl_tax" BIGINT,
    "updated_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- Two dates, each changed by its own write: the facts' never tells a reader
    -- without budget:read that the amount changed, and neither write refuses
    -- the other as stale.
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "amount_updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pk_worksite_contracts" PRIMARY KEY ("worksite_id"),
    CONSTRAINT "ck_worksite_contracts_label" CHECK ("label" = btrim("label") AND char_length("label") BETWEEN 1 AND 500),
    CONSTRAINT "ck_worksite_contracts_tender_number" CHECK ("tender_number" IS NULL OR ("tender_number" = btrim("tender_number") AND char_length("tender_number") BETWEEN 1 AND 100)),
    CONSTRAINT "ck_worksite_contracts_lot" CHECK ("lot" IS NULL OR ("lot" = btrim("lot") AND char_length("lot") BETWEEN 1 AND 100)),
    CONSTRAINT "ck_worksite_contracts_duration_days" CHECK ("duration_days" IS NULL OR "duration_days" BETWEEN 1 AND 3650),
    CONSTRAINT "ck_worksite_contracts_vat_permille" CHECK ("vat_permille" IS NULL OR "vat_permille" BETWEEN 0 AND 1000),
    CONSTRAINT "ck_worksite_contracts_retention_permille" CHECK ("retention_permille" IS NULL OR "retention_permille" BETWEEN 0 AND 1000),
    CONSTRAINT "ck_worksite_contracts_performance_bond_permille" CHECK ("performance_bond_permille" IS NULL OR "performance_bond_permille" BETWEEN 0 AND 1000),
    CONSTRAINT "ck_worksite_contracts_penalty_per_day_divisor" CHECK ("penalty_per_day_divisor" IS NULL OR "penalty_per_day_divisor" BETWEEN 1 AND 100000),
    CONSTRAINT "ck_worksite_contracts_penalty_cap_permille" CHECK ("penalty_cap_permille" IS NULL OR "penalty_cap_permille" BETWEEN 0 AND 1000),
    CONSTRAINT "ck_worksite_contracts_warranty_months" CHECK ("warranty_months" IS NULL OR "warranty_months" BETWEEN 0 AND 120),
    CONSTRAINT "ck_worksite_contracts_amount_excl_tax" CHECK ("amount_excl_tax" IS NULL OR "amount_excl_tax" BETWEEN 0 AND 1000000000000)
);

CREATE INDEX "ix_worksite_contracts_organization_id" ON "public"."worksite_contracts"("organization_id");
-- What a source's key names: the sheet of its own company.
CREATE UNIQUE INDEX "uq_worksite_contracts_worksite_id_organization_id" ON "public"."worksite_contracts"("worksite_id", "organization_id");

-- What a sheet's key names: its worksite, of the same company.
CREATE UNIQUE INDEX "uq_worksites_id_organization_id" ON "public"."worksites"("id", "organization_id");

-- The sheet's company is its worksite's, never another: the sources rest on it.
-- Restrict, as the schedule: a worksite is soft-deleted, its sheet stays.
ALTER TABLE "public"."worksite_contracts" ADD CONSTRAINT "fk_worksite_contracts_worksites"
    FOREIGN KEY ("worksite_id", "organization_id") REFERENCES "public"."worksites"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Where a field of a sheet was read in the tender file (docs/28, step 6): a
-- file of the same company and worksite, and its page from 1. Written by
-- reading the tender file only, and a field changed by hand loses its source.
CREATE TABLE "public"."worksite_contract_sources" (
    "worksite_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "field" TEXT NOT NULL,
    "file_id" UUID NOT NULL,
    "page" INTEGER NOT NULL,

    CONSTRAINT "pk_worksite_contract_sources" PRIMARY KEY ("worksite_id", "field"),
    -- WORKSITE_CONTRACT_FIELDS in @chantia/shared, word for word: a test compares them.
    CONSTRAINT "ck_worksite_contract_sources_field" CHECK ("field" IN ('label', 'tenderNumber', 'lot', 'durationDays', 'orderToStartDate', 'vatPermille', 'retentionPermille', 'performanceBondPermille', 'penaltyPerDayDivisor', 'penaltyCapPermille', 'warrantyMonths', 'priceRevision', 'amountExclTax')),
    CONSTRAINT "ck_worksite_contract_sources_page" CHECK ("page" BETWEEN 1 AND 10000)
);

CREATE INDEX "ix_worksite_contract_sources_organization_id" ON "public"."worksite_contract_sources"("organization_id");
CREATE INDEX "ix_worksite_contract_sources_file_id" ON "public"."worksite_contract_sources"("file_id");
-- What a source names: a file of its own company and worksite, never another's.
CREATE UNIQUE INDEX "uq_files_id_organization_id_worksite_id" ON "public"."files"("id", "organization_id", "worksite_id");

ALTER TABLE "public"."worksite_contract_sources" ADD CONSTRAINT "fk_worksite_contract_sources_worksite_contracts"
    FOREIGN KEY ("worksite_id", "organization_id") REFERENCES "public"."worksite_contracts"("worksite_id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
-- A file deleted takes its source with it, never the value.
ALTER TABLE "public"."worksite_contract_sources" ADD CONSTRAINT "fk_worksite_contract_sources_files"
    FOREIGN KEY ("file_id", "organization_id", "worksite_id") REFERENCES "public"."files"("id", "organization_id", "worksite_id") ON DELETE CASCADE ON UPDATE NO ACTION;
