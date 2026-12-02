-- The daily roll call (docs/02 §6, decided on 2 December 2026: by day and by
-- worksite, the task deduced from the worker's assignments).
--
-- `organization_id`: every business row carries its tenant, so the Prisma
-- extension filters it on its own (docs/09). `timesheets` predated the rule
-- and hung off `worksites` only — a direct read of the table would have
-- crossed tenants. Filled from the worksite before it becomes NOT NULL.
ALTER TABLE "public"."timesheets" ADD COLUMN "organization_id" UUID;
UPDATE "public"."timesheets" AS t
   SET "organization_id" = w."organization_id"
  FROM "public"."worksites" AS w
 WHERE w."id" = t."worksite_id";
ALTER TABLE "public"."timesheets" ALTER COLUMN "organization_id" SET NOT NULL;
CREATE INDEX "ix_timesheets_organization_id" ON "public"."timesheets"("organization_id");

-- The task the day is costed on. A task removed from the planning leaves the
-- day recorded and uncosted rather than erasing it.
ALTER TABLE "public"."timesheets" ADD COLUMN "task_id" UUID;
ALTER TABLE "public"."timesheets"
  ADD CONSTRAINT "fk_timesheets_worksite_tasks" FOREIGN KEY ("task_id")
  REFERENCES "public"."worksite_tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "ix_timesheets_task_id" ON "public"."timesheets"("task_id");

-- Validation locks the day: only `timesheet:correct` changes it afterwards.
-- The validator is an account, referenced without a foreign key across
-- contexts (docs/10).
ALTER TABLE "public"."timesheets" ADD COLUMN "validated_at" TIMESTAMP(3);
ALTER TABLE "public"."timesheets" ADD COLUMN "validated_by_id" UUID;

-- The roll call is read a worksite and a day at a time. The composite index
-- also serves every lookup by worksite alone, so the single one goes.
CREATE INDEX "ix_timesheets_worksite_id_date" ON "public"."timesheets"("worksite_id", "date");
DROP INDEX "public"."ix_timesheets_worksite_id";
