-- pay_mode keeps its value month: Postgres never takes a value out of an enum, and a day kept with it would lose its meaning.
UPDATE "public"."access_profiles" SET "permissions" = array_remove("permissions", 'payroll:validate');
DROP TRIGGER "tg_payroll_line_validations_frozen" ON "public"."payroll_line_validations";
DROP FUNCTION "public"."payroll_line_validation_frozen"();
DROP TABLE "public"."payroll_line_validations";
ALTER TABLE "public"."payroll_months" DROP COLUMN "salary_change_rule";
DROP TABLE "public"."payroll_settings";
ALTER TABLE "public"."timesheets" DROP CONSTRAINT "ck_timesheets_absence_full", DROP CONSTRAINT "ck_timesheets_absence_part", DROP COLUMN "absence_part", DROP COLUMN "absence";
ALTER TABLE "public"."workers" DROP CONSTRAINT "ck_workers_rate", DROP COLUMN "rate", DROP COLUMN "pay_basis";
DROP TYPE "public"."salary_change_rule";
DROP TYPE "public"."absence_part";
DROP TYPE "public"."absence_kind";
DROP TYPE "public"."pay_basis";
