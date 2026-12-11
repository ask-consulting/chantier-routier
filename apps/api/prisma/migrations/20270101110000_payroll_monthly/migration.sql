-- The pay by the month (docs/21, « Mode de paie »): the way of paying on the
-- worker's file, the absence typed on the roll call, the company's rule for a
-- salary changed within a month, and the accountant's validation of each line.

-- Never used in this migration: a value added to an enum is usable once committed.
ALTER TYPE "public"."pay_mode" ADD VALUE IF NOT EXISTS 'month';

CREATE TYPE "public"."pay_basis" AS ENUM ('hour', 'day', 'month');
CREATE TYPE "public"."absence_kind" AS ENUM ('paid_leave', 'unpaid_leave', 'unjustified');
CREATE TYPE "public"."absence_part" AS ENUM ('full', 'half');
CREATE TYPE "public"."salary_change_rule" AS ENUM ('prorata', 'wholeMonth');

-- The file's way of paying and its amount, in millimes: by the hour, by the day,
-- or the monthly salary. hourly_rate stays one version, written with them.
ALTER TABLE "public"."workers"
    ADD COLUMN "pay_basis" "public"."pay_basis",
    ADD COLUMN "rate" BIGINT,
    ADD CONSTRAINT "ck_workers_rate" CHECK ("rate" IS NULL OR ("pay_basis" IS NOT NULL AND "rate" > 0 AND "rate" <= 1000000000));
-- A file with a rate is paid by the hour, as it was. One without stays without a basis.
-- So does one whose rate is outside what ck_workers_rate holds (hourly_rate never
-- had a bound): its pay is set again by hand, and the count is shown at deploy.
UPDATE "public"."workers" SET "pay_basis" = 'hour', "rate" = "hourly_rate" WHERE "hourly_rate" > 0 AND "hourly_rate" <= 1000000000;
DO $$
DECLARE
    left_out BIGINT;
BEGIN
    SELECT count(*) INTO left_out FROM "public"."workers" WHERE "hourly_rate" IS NOT NULL AND "pay_basis" IS NULL;
    IF left_out > 0 THEN
        RAISE NOTICE 'payroll_monthly: % worker file(s) left without a basis, rate out of bounds', left_out;
    END IF;
END $$;

-- Why absent, for the whole day or half of it. A whole day goes only with a day absent.
ALTER TABLE "public"."timesheets"
    ADD COLUMN "absence" "public"."absence_kind",
    ADD COLUMN "absence_part" "public"."absence_part",
    ADD CONSTRAINT "ck_timesheets_absence_part" CHECK (("absence" IS NULL) = ("absence_part" IS NULL)),
    ADD CONSTRAINT "ck_timesheets_absence_full" CHECK ("absence" IS NULL OR "absence_part" = 'half' OR "present" = false);

-- The company's rule, one row each, the default until one is written.
CREATE TABLE "public"."payroll_settings" (
    "organization_id" UUID NOT NULL,
    "salary_change_rule" "public"."salary_change_rule" NOT NULL DEFAULT 'prorata',
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pk_payroll_settings" PRIMARY KEY ("organization_id")
);

-- Frozen with the month at its closing. The months closed before kept the default.
ALTER TABLE "public"."payroll_months" ADD COLUMN "salary_change_rule" "public"."salary_change_rule" NOT NULL DEFAULT 'prorata';

-- The accountant's validations, each kept: a line is validated while its last one
-- holds the amount worked out today, and proposed again once that amount changes.
-- Who validated is the account only, named when read.
CREATE TABLE "public"."payroll_line_validations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "month" CHAR(7) NOT NULL,
    "worker_id" UUID NOT NULL,
    -- The month's own base as worked out when validated: below zero when the advances pass the gross.
    "computed_amount" BIGINT NOT NULL,
    "retained_amount" BIGINT NOT NULL,
    "reason" TEXT,
    "validated_by_id" UUID,
    "validated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pk_payroll_line_validations" PRIMARY KEY ("id"),
    CONSTRAINT "ck_payroll_line_validations_month" CHECK ("month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
    CONSTRAINT "ck_payroll_line_validations_retained" CHECK ("retained_amount" >= 0 AND "retained_amount" <= 1000000000),
    -- Another amount than the one worked out, only with its reason. A reason is never blank, at most 500 characters.
    CONSTRAINT "ck_payroll_line_validations_reason" CHECK ("retained_amount" = "computed_amount" OR "reason" IS NOT NULL),
    CONSTRAINT "ck_payroll_line_validations_reason_text" CHECK ("reason" IS NULL OR length(btrim("reason")) BETWEEN 1 AND 500)
);

CREATE INDEX "ix_payroll_line_validations_organization_id_month_worker_id" ON "public"."payroll_line_validations"("organization_id", "month", "worker_id", "validated_at" DESC);
CREATE INDEX "ix_payroll_line_validations_worker_id" ON "public"."payroll_line_validations"("worker_id");

ALTER TABLE "public"."payroll_line_validations" ADD CONSTRAINT "fk_payroll_line_validations_workers"
    FOREIGN KEY ("worker_id", "organization_id") REFERENCES "public"."workers"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."payroll_line_validations" ADD CONSTRAINT "fk_payroll_line_validations_app_users"
    FOREIGN KEY ("validated_by_id") REFERENCES "identity"."app_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Never changed, never deleted: the next validation replaces it. Two exceptions,
-- exactly: an account erased sets its validator to null, and the demonstration's purge.
CREATE FUNCTION "public"."payroll_line_validation_frozen"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF "public"."purging_organization"(OLD."organization_id") THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'payroll_line_validations are never deleted' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD."validated_by_id" IS NOT NULL AND NEW."validated_by_id" IS NULL
     AND (NEW."id", NEW."organization_id", NEW."month", NEW."worker_id", NEW."computed_amount", NEW."retained_amount", NEW."reason", NEW."validated_at")
         IS NOT DISTINCT FROM
         (OLD."id", OLD."organization_id", OLD."month", OLD."worker_id", OLD."computed_amount", OLD."retained_amount", OLD."reason", OLD."validated_at") THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'a payroll_line_validation is never changed' USING ERRCODE = 'integrity_constraint_violation';
END;
$$;

CREATE TRIGGER "tg_payroll_line_validations_frozen"
    BEFORE UPDATE OR DELETE ON "public"."payroll_line_validations"
    FOR EACH ROW EXECUTE FUNCTION "public"."payroll_line_validation_frozen"();

-- The new right goes to whoever already manages the pay, so that no closing is
-- blocked on the day this ships. Given here, never before: the code exists from now.
UPDATE "public"."access_profiles"
    SET "permissions" = array_append("permissions", 'payroll:validate')
    WHERE 'payroll:manage' = ANY("permissions") AND NOT ('payroll:validate' = ANY("permissions"));
