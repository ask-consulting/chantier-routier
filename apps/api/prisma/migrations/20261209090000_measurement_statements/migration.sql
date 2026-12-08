-- Measurement statements (attachements, docs/02 §3.14): what the company and
-- the client's side agree was done over a period, item by item. Signed, a
-- statement never moves again — the trigger below refuses it, whatever writes.

CREATE TYPE "public"."measurement_status" AS ENUM ('draft', 'submitted', 'signed');
CREATE TYPE "public"."signature_mode" AS ENUM ('external', 'offline');

CREATE TABLE "public"."measurement_statements" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "worksite_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "status" "public"."measurement_status" NOT NULL DEFAULT 'draft',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by_id" UUID NOT NULL,
    "created_by_label" TEXT NOT NULL,
    "submitted_at" TIMESTAMP(3),
    "return_reason" TEXT,
    "signed_at" TIMESTAMP(3),
    "signature_mode" "public"."signature_mode",
    "signed_by_id" UUID,
    "signed_by_label" TEXT,
    "signer_name" TEXT,
    "signature_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pk_measurement_statements" PRIMARY KEY ("id"),
    CONSTRAINT "ck_measurement_statements_number_positive" CHECK ("number" > 0),
    CONSTRAINT "ck_measurement_statements_period_order" CHECK ("period_end" >= "period_start"),
    -- Submitted or signed: it was submitted.
    CONSTRAINT "ck_measurement_statements_submitted" CHECK ("status" = 'draft' OR "submitted_at" IS NOT NULL),
    -- Signed exactly when it carries a signature: when, how and by whom.
    CONSTRAINT "ck_measurement_statements_signed" CHECK (
        ("status" = 'signed') = ("signed_at" IS NOT NULL AND "signature_mode" IS NOT NULL AND "signed_by_id" IS NOT NULL AND "signed_by_label" IS NOT NULL)
    ),
    -- Offline: the name of who signed on paper, and why, both written.
    CONSTRAINT "ck_measurement_statements_offline" CHECK (
        "signature_mode" IS DISTINCT FROM 'offline'
        OR (btrim(coalesce("signer_name", '')) <> '' AND btrim(coalesce("signature_reason", '')) <> '')
    )
);

CREATE TABLE "public"."measurement_lines" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "statement_id" UUID NOT NULL,
    "contract_item_id" UUID NOT NULL,
    "proposed_quantity" DECIMAL(14,3) NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pk_measurement_lines" PRIMARY KEY ("id"),
    CONSTRAINT "ck_measurement_lines_note_not_blank" CHECK ("note" IS NULL OR btrim("note") <> ''),
    -- A deduction always says why.
    CONSTRAINT "ck_measurement_lines_deduction_noted" CHECK ("quantity" >= 0 OR "note" IS NOT NULL)
);

CREATE INDEX "ix_measurement_statements_organization_id" ON "public"."measurement_statements"("organization_id");
CREATE UNIQUE INDEX "uq_measurement_statements_worksite_id_number" ON "public"."measurement_statements"("worksite_id", "number");
CREATE INDEX "ix_measurement_lines_organization_id" ON "public"."measurement_lines"("organization_id");
CREATE INDEX "ix_measurement_lines_contract_item_id" ON "public"."measurement_lines"("contract_item_id");
CREATE UNIQUE INDEX "uq_measurement_lines_statement_id_contract_item_id" ON "public"."measurement_lines"("statement_id", "contract_item_id");

ALTER TABLE "public"."measurement_statements" ADD CONSTRAINT "fk_measurement_statements_worksites" FOREIGN KEY ("worksite_id") REFERENCES "public"."worksites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."measurement_lines" ADD CONSTRAINT "fk_measurement_lines_measurement_statements" FOREIGN KEY ("statement_id") REFERENCES "public"."measurement_statements"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "public"."measurement_lines" ADD CONSTRAINT "fk_measurement_lines_contract_items" FOREIGN KEY ("contract_item_id") REFERENCES "public"."contract_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A signed statement is frozen: it is never deleted, never leaves `signed`,
-- and none of what it says changes. Only `updated_at`, a technical column,
-- may move. The columns are named one by one, so that a column added later
-- is not frozen by accident — nor left out without a decision.
--
-- One door, for a delete only: the purge of a whole company, which names that
-- company for its own transaction alone — `set_config('chantia.purge_org',
-- <id>, true)`, as the demo's reset does. It opens the rows of that company,
-- never another's, and closes with the transaction.
CREATE FUNCTION "public"."purging_organization"(org UUID) RETURNS BOOLEAN AS $$
    SELECT org = NULLIF(current_setting('chantia.purge_org', true), '')::UUID;
$$ LANGUAGE sql STABLE;

CREATE FUNCTION "public"."measurement_statements_frozen"() RETURNS trigger AS $$
BEGIN
    IF OLD."status" <> 'signed' OR (TG_OP = 'DELETE' AND "public"."purging_organization"(OLD."organization_id")) THEN
        RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
    END IF;
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'measurement statement % is signed: it cannot be deleted', OLD."id"
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    IF (NEW."organization_id", NEW."worksite_id", NEW."number", NEW."period_start", NEW."period_end",
        NEW."status", NEW."version", NEW."created_by_id", NEW."created_by_label", NEW."submitted_at",
        NEW."return_reason", NEW."signed_at", NEW."signature_mode", NEW."signed_by_id", NEW."signed_by_label",
        NEW."signer_name", NEW."signature_reason", NEW."created_at")
       IS DISTINCT FROM
       (OLD."organization_id", OLD."worksite_id", OLD."number", OLD."period_start", OLD."period_end",
        OLD."status", OLD."version", OLD."created_by_id", OLD."created_by_label", OLD."submitted_at",
        OLD."return_reason", OLD."signed_at", OLD."signature_mode", OLD."signed_by_id", OLD."signed_by_label",
        OLD."signer_name", OLD."signature_reason", OLD."created_at") THEN
        RAISE EXCEPTION 'measurement statement % is signed: it cannot change', OLD."id"
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "tg_measurement_statements_frozen"
    BEFORE UPDATE OR DELETE ON "public"."measurement_statements"
    FOR EACH ROW EXECUTE FUNCTION "public"."measurement_statements_frozen"();

-- Its lines likewise: none added, removed or changed once it is signed —
-- on the statement they leave as on the one they would join.
CREATE FUNCTION "public"."measurement_lines_frozen"() RETURNS trigger AS $$
BEGIN
    IF TG_OP = 'DELETE' AND "public"."purging_organization"(OLD."organization_id") THEN
        RETURN OLD;
    END IF;
    IF TG_OP IN ('UPDATE', 'DELETE') AND EXISTS (
        SELECT 1 FROM "public"."measurement_statements" s WHERE s."id" = OLD."statement_id" AND s."status" = 'signed'
    ) THEN
        IF TG_OP = 'DELETE' OR (NEW."organization_id", NEW."statement_id", NEW."contract_item_id", NEW."proposed_quantity",
            NEW."quantity", NEW."note", NEW."created_at")
           IS DISTINCT FROM
           (OLD."organization_id", OLD."statement_id", OLD."contract_item_id", OLD."proposed_quantity",
            OLD."quantity", OLD."note", OLD."created_at") THEN
            RAISE EXCEPTION 'measurement statement % is signed: its lines cannot change', OLD."statement_id"
                USING ERRCODE = 'integrity_constraint_violation';
        END IF;
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') AND EXISTS (
        SELECT 1 FROM "public"."measurement_statements" s WHERE s."id" = NEW."statement_id" AND s."status" = 'signed'
    ) AND (TG_OP = 'INSERT' OR NEW."statement_id" <> OLD."statement_id") THEN
        RAISE EXCEPTION 'measurement statement % is signed: no line joins it', NEW."statement_id"
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "tg_measurement_lines_frozen"
    BEFORE INSERT OR UPDATE OR DELETE ON "public"."measurement_lines"
    FOR EACH ROW EXECUTE FUNCTION "public"."measurement_lines_frozen"();

-- Preset profiles, found again by their key whatever a company renames them.
ALTER TABLE "public"."access_profiles" ADD COLUMN "preset_key" TEXT;
CREATE UNIQUE INDEX "uq_access_profiles_organization_id_preset_key" ON "public"."access_profiles"("organization_id", "preset_key");

-- The maître d'œuvre's, in every company there is (PRESET_PROFILES). A
-- company that already named one of its profiles so keeps its own: nothing
-- is created over it (uq_access_profiles_organization_id_name).
INSERT INTO "public"."access_profiles" ("organization_id", "name", "description", "permissions", "is_admin", "preset_key")
SELECT o."id", 'Maître d''œuvre', 'Lit le chantier et ses attachements, et les vise pour le client.',
       ARRAY['worksite:read', 'measurement:read', 'measurement:sign']::TEXT[], FALSE, 'engineer'
FROM "identity"."organizations" o
ON CONFLICT DO NOTHING;

-- The base profile gets what ROLE_PERMISSIONS now gives its role: each
-- permission it lacks, once, after those it has — one already added by hand
-- is not doubled, and does not keep the other from being added.
UPDATE "public"."access_profiles"
SET "permissions" = "permissions" || ARRAY(
        SELECT p FROM unnest(ARRAY['measurement:read', 'measurement:manage']::TEXT[]) WITH ORDINALITY AS wanted(p, n)
        WHERE NOT (p = ANY ("permissions")) ORDER BY n
    ),
    "updated_at" = CURRENT_TIMESTAMP
WHERE "base_key" = 'site_manager' AND NOT ("permissions" @> ARRAY['measurement:read', 'measurement:manage']::TEXT[]);
