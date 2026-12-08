-- Run by hand only, to undo 20261224090000_composite_keys: the keys as they were before.
ALTER TABLE "public"."timesheet_corrections" DROP CONSTRAINT IF EXISTS "fk_timesheet_corrections_previous_task";
ALTER TABLE "public"."timesheet_corrections" DROP CONSTRAINT IF EXISTS "fk_timesheet_corrections_task";
DROP INDEX IF EXISTS "public"."ix_timesheet_corrections_previous_task_id";
DROP INDEX IF EXISTS "public"."ix_timesheet_corrections_task_id";
ALTER TABLE "public"."payroll_month_regularizations" DROP CONSTRAINT "fk_payroll_month_regularizations_payroll_months";
ALTER TABLE "public"."payroll_month_regularizations" ADD CONSTRAINT "fk_payroll_month_regularizations_payroll_months"
    FOREIGN KEY ("payroll_month_id") REFERENCES "public"."payroll_months"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
DROP INDEX IF EXISTS "public"."uq_payroll_months_id_organization_id";
ALTER TABLE "public"."worksite_tasks" DROP CONSTRAINT "fk_worksite_tasks_parent";
ALTER TABLE "public"."worksite_tasks" ADD CONSTRAINT "fk_worksite_tasks_parent"
    FOREIGN KEY ("parent_id") REFERENCES "public"."worksite_tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
