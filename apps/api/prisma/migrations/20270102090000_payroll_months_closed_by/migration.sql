-- Who closed a month: the account, never their name kept here. The name is read
-- with the month, from the company's accounts, so erasing an account erases it
-- here too: the account goes to NULL, and the month stays as it was frozen.

-- The month row gets its own guard: the purge, and the closer set to NULL alone.
-- Its lines, lump sums and regularizations keep payroll_month_frozen.
CREATE FUNCTION "public"."payroll_month_closed_frozen"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF "public"."purging_organization"(OLD."organization_id") THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION '%: a closed month cannot change', TG_TABLE_NAME USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD."closed_by_id" IS NOT NULL AND NEW."closed_by_id" IS NULL
     AND (NEW."id", NEW."organization_id", NEW."month", NEW."closed_at", NEW."salary_change_rule")
         IS NOT DISTINCT FROM
         (OLD."id", OLD."organization_id", OLD."month", OLD."closed_at", OLD."salary_change_rule") THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION '%: a closed month cannot change', TG_TABLE_NAME USING ERRCODE = 'integrity_constraint_violation';
END;
$$;

DROP TRIGGER "tg_payroll_months_frozen" ON "public"."payroll_months";
CREATE TRIGGER "tg_payroll_months_frozen" BEFORE UPDATE OR DELETE ON "public"."payroll_months"
    FOR EACH ROW EXECUTE FUNCTION "public"."payroll_month_closed_frozen"();

ALTER TABLE "public"."payroll_months" ALTER COLUMN "closed_by_id" DROP NOT NULL;

-- An account erased before: its id led nowhere, and the foreign key needs it gone.
UPDATE "public"."payroll_months" AS m SET "closed_by_id" = NULL
WHERE NOT EXISTS (SELECT 1 FROM "identity"."app_users" AS u WHERE u."id" = m."closed_by_id");

ALTER TABLE "public"."payroll_months" ADD CONSTRAINT "fk_payroll_months_app_users"
    FOREIGN KEY ("closed_by_id") REFERENCES "identity"."app_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "ix_payroll_months_closed_by_id" ON "public"."payroll_months"("closed_by_id");

-- The names written so far go with the column: an account still there is named
-- again when the month is read, an erased one no longer is.
ALTER TABLE "public"."payroll_months" DROP COLUMN "closed_by_label";
