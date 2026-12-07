-- Keys the code already keeps, now kept by the database too (security review of
-- #345 and #349): a line's parent is of its company and worksite; a month's
-- regularization, of its company; a day's history names lines that exist.
--
-- Each key is added NOT VALID, then validated at once when no row from before
-- breaks it. A row that does is never rewritten — the history of a day least of
-- all: the key then stays NOT VALID (still enforced on every new row and every
-- delete), and the rows are counted by the query at the end of this file.

-- 1. A line's parent: same company, same worksite (unique key already there).
ALTER TABLE "public"."worksite_tasks" DROP CONSTRAINT "fk_worksite_tasks_parent";
ALTER TABLE "public"."worksite_tasks" ADD CONSTRAINT "fk_worksite_tasks_parent"
    FOREIGN KEY ("parent_id", "organization_id", "worksite_id") REFERENCES "public"."worksite_tasks"("id", "organization_id", "worksite_id")
    ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;

-- 2. A regularization's month: same company.
CREATE UNIQUE INDEX "uq_payroll_months_id_organization_id" ON "public"."payroll_months"("id", "organization_id");
ALTER TABLE "public"."payroll_month_regularizations" DROP CONSTRAINT "fk_payroll_month_regularizations_payroll_months";
ALTER TABLE "public"."payroll_month_regularizations" ADD CONSTRAINT "fk_payroll_month_regularizations_payroll_months"
    FOREIGN KEY ("payroll_month_id", "organization_id") REFERENCES "public"."payroll_months"("id", "organization_id")
    ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;

-- 3. A day's history: the lines it names, before and after, kept while it does —
-- lines of its own company (both columns). NO ACTION, not RESTRICT: checked at
-- the end of the statement, so that deleting a worksite or a company cascades
-- in whatever order and is judged once done (as `expenses.task_id`).
CREATE INDEX "ix_timesheet_corrections_task_id" ON "public"."timesheet_corrections"("task_id");
CREATE INDEX "ix_timesheet_corrections_previous_task_id" ON "public"."timesheet_corrections"("previous_task_id");
ALTER TABLE "public"."timesheet_corrections" ADD CONSTRAINT "fk_timesheet_corrections_task"
    FOREIGN KEY ("task_id", "organization_id") REFERENCES "public"."worksite_tasks"("id", "organization_id") ON DELETE NO ACTION ON UPDATE CASCADE NOT VALID;
ALTER TABLE "public"."timesheet_corrections" ADD CONSTRAINT "fk_timesheet_corrections_previous_task"
    FOREIGN KEY ("previous_task_id", "organization_id") REFERENCES "public"."worksite_tasks"("id", "organization_id") ON DELETE NO ACTION ON UPDATE CASCADE NOT VALID;

-- Validated each when nothing from before breaks it; otherwise left NOT VALID, said.
DO $$
DECLARE
    broken BIGINT;
BEGIN
    SELECT count(*) INTO broken FROM "public"."worksite_tasks" "t"
    WHERE "t"."parent_id" IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM "public"."worksite_tasks" "p"
        WHERE "p"."id" = "t"."parent_id" AND "p"."organization_id" = "t"."organization_id" AND "p"."worksite_id" = "t"."worksite_id");
    IF broken = 0 THEN
        ALTER TABLE "public"."worksite_tasks" VALIDATE CONSTRAINT "fk_worksite_tasks_parent";
    ELSE
        RAISE NOTICE 'fk_worksite_tasks_parent left NOT VALID: % line(s) under a parent of another worksite', broken;
    END IF;

    SELECT count(*) INTO broken FROM "public"."payroll_month_regularizations" "r"
    WHERE NOT EXISTS (SELECT 1 FROM "public"."payroll_months" "m" WHERE "m"."id" = "r"."payroll_month_id" AND "m"."organization_id" = "r"."organization_id");
    IF broken = 0 THEN
        ALTER TABLE "public"."payroll_month_regularizations" VALIDATE CONSTRAINT "fk_payroll_month_regularizations_payroll_months";
    ELSE
        RAISE NOTICE 'fk_payroll_month_regularizations_payroll_months left NOT VALID: % row(s)', broken;
    END IF;

    SELECT count(*) INTO broken FROM "public"."timesheet_corrections" "c"
    WHERE "c"."task_id" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "public"."worksite_tasks" "t" WHERE "t"."id" = "c"."task_id" AND "t"."organization_id" = "c"."organization_id");
    IF broken = 0 THEN
        ALTER TABLE "public"."timesheet_corrections" VALIDATE CONSTRAINT "fk_timesheet_corrections_task";
    ELSE
        RAISE NOTICE 'fk_timesheet_corrections_task left NOT VALID: % correction(s) naming a line gone', broken;
    END IF;

    SELECT count(*) INTO broken FROM "public"."timesheet_corrections" "c"
    WHERE "c"."previous_task_id" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "public"."worksite_tasks" "t" WHERE "t"."id" = "c"."previous_task_id" AND "t"."organization_id" = "c"."organization_id");
    IF broken = 0 THEN
        ALTER TABLE "public"."timesheet_corrections" VALIDATE CONSTRAINT "fk_timesheet_corrections_previous_task";
    ELSE
        RAISE NOTICE 'fk_timesheet_corrections_previous_task left NOT VALID: % correction(s) naming a line gone', broken;
    END IF;
END $$;

-- After the deploy (run by hand, read only): each key, its table, and whether it was validated.
--   SELECT conrelid::regclass AS "table", conname, convalidated FROM pg_constraint WHERE conname IN (
--     'fk_worksite_tasks_parent', 'fk_payroll_month_regularizations_payroll_months',
--     'fk_timesheet_corrections_task', 'fk_timesheet_corrections_previous_task') ORDER BY 1, 2;
--
-- Validating here holds a lock on each table while it is read: fine at today's
-- sizes. The day a table is large, a key is added NOT VALID in one migration and
-- validated in a later one, on its own.
