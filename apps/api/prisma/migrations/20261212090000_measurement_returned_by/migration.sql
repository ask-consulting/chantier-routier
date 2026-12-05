-- Who sent a statement back to draft, the last time: the company itself, or
-- the engineer (4b), who reads it submitted and refuses it with a reason.
ALTER TABLE "public"."measurement_statements"
    ADD COLUMN "returned_by_id" UUID,
    ADD COLUMN "returned_by_label" TEXT,
    ADD COLUMN "returned_by_engineer" BOOLEAN NOT NULL DEFAULT false;

-- Named together, or not at all — and an engineer's return is a named one.
ALTER TABLE "public"."measurement_statements"
    ADD CONSTRAINT "ck_measurement_statements_returned_by" CHECK (
        ("returned_by_id" IS NULL) = ("returned_by_label" IS NULL)
        AND ("returned_by_engineer" = false OR "returned_by_id" IS NOT NULL)
    );

-- The frozen columns of a signed statement, named one by one: the three new
-- ones join them, so that a signed statement keeps who sent it back before.
CREATE OR REPLACE FUNCTION "public"."measurement_statements_frozen"() RETURNS trigger AS $$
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
        NEW."return_reason", NEW."returned_by_id", NEW."returned_by_label", NEW."returned_by_engineer",
        NEW."signed_at", NEW."signature_mode", NEW."signed_by_id", NEW."signed_by_label",
        NEW."signer_name", NEW."signature_reason", NEW."created_at")
       IS DISTINCT FROM
       (OLD."organization_id", OLD."worksite_id", OLD."number", OLD."period_start", OLD."period_end",
        OLD."status", OLD."version", OLD."created_by_id", OLD."created_by_label", OLD."submitted_at",
        OLD."return_reason", OLD."returned_by_id", OLD."returned_by_label", OLD."returned_by_engineer",
        OLD."signed_at", OLD."signature_mode", OLD."signed_by_id", OLD."signed_by_label",
        OLD."signer_name", OLD."signature_reason", OLD."created_at") THEN
        RAISE EXCEPTION 'measurement statement % is signed: it cannot change', OLD."id"
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
