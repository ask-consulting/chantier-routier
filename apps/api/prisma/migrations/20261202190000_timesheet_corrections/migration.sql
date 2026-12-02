-- A change made to a validated day of the roll call: who, when, why, and what
-- the day said before and after (decided on 2 December 2026). The validated day
-- is the one pay is computed from; changing it afterwards leaves a trace.
CREATE TABLE "public"."timesheet_corrections" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "timesheet_id" UUID NOT NULL,
  -- The account, with no foreign key across contexts (docs/10), and its email
  -- at the time: a name changed later must not rewrite who corrected.
  "corrected_by_id" UUID NOT NULL,
  "corrected_by_label" TEXT NOT NULL,
  "previous_present" BOOLEAN NOT NULL,
  "previous_hours" DECIMAL(6,2) NOT NULL,
  "previous_task_id" UUID,
  "present" BOOLEAN NOT NULL,
  "hours" DECIMAL(6,2) NOT NULL,
  "task_id" UUID,
  "reason" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pk_timesheet_corrections" PRIMARY KEY ("id"),
  CONSTRAINT "fk_timesheet_corrections_timesheets" FOREIGN KEY ("timesheet_id") REFERENCES "public"."timesheets"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ck_timesheet_corrections_reason" CHECK (btrim("reason") <> '')
);
CREATE INDEX "ix_timesheet_corrections_organization_id" ON "public"."timesheet_corrections"("organization_id");
CREATE INDEX "ix_timesheet_corrections_timesheet_id" ON "public"."timesheet_corrections"("timesheet_id");
