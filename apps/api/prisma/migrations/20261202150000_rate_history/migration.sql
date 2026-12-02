-- A worker's rate history, and the rate frozen on each day of the roll call
-- (decided on 2 December 2026). docs/02 §1: « un taux est figé au moment du
-- travail » — a raise changes the days after it, never the ones before.
CREATE TYPE "public"."rate_change_scope" AS ENUM ('worker', 'worksite', 'task');

CREATE TABLE "public"."worker_rate_changes" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "worker_id" UUID NOT NULL,
  "scope" "public"."rate_change_scope" NOT NULL,
  "worksite_id" UUID,
  "task_id" UUID,
  -- The task_workers or worksite_workers row, which may since be removed: the
  -- history outlives it, hence no foreign key.
  "assignment_id" UUID,
  "pay_mode" "public"."pay_mode" NOT NULL,
  "previous_rate" BIGINT,
  "rate" BIGINT NOT NULL,
  "effective_from" DATE NOT NULL,
  "reason" TEXT,
  "changed_by_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pk_worker_rate_changes" PRIMARY KEY ("id"),
  CONSTRAINT "fk_worker_rate_changes_workers" FOREIGN KEY ("worker_id") REFERENCES "public"."workers"("id") ON DELETE NO ACTION ON UPDATE CASCADE,
  CONSTRAINT "fk_worker_rate_changes_worksites" FOREIGN KEY ("worksite_id") REFERENCES "public"."worksites"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "fk_worker_rate_changes_worksite_tasks" FOREIGN KEY ("task_id") REFERENCES "public"."worksite_tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "ix_worker_rate_changes_organization_id" ON "public"."worker_rate_changes"("organization_id");
CREATE INDEX "ix_worker_rate_changes_worker_id" ON "public"."worker_rate_changes"("worker_id");
CREATE INDEX "ix_worker_rate_changes_assignment_id" ON "public"."worker_rate_changes"("assignment_id");

-- The history starts with the rates already in place, each from the day it
-- was set: the worker's own (by the hour), then every attachment and task.
INSERT INTO "public"."worker_rate_changes"
  ("id", "organization_id", "worker_id", "scope", "pay_mode", "rate", "effective_from")
SELECT gen_random_uuid(), w."organization_id", w."id", 'worker', 'hour', w."hourly_rate", w."created_at"::date
  FROM "public"."workers" AS w;

INSERT INTO "public"."worker_rate_changes"
  ("id", "organization_id", "worker_id", "scope", "worksite_id", "assignment_id", "pay_mode", "rate", "effective_from")
SELECT gen_random_uuid(), ww."organization_id", ww."worker_id", 'worksite', ww."worksite_id", ww."id", ww."pay_mode", ww."rate", ww."created_at"::date
  FROM "public"."worksite_workers" AS ww;

INSERT INTO "public"."worker_rate_changes"
  ("id", "organization_id", "worker_id", "scope", "worksite_id", "task_id", "assignment_id", "pay_mode", "rate", "effective_from")
SELECT gen_random_uuid(), tw."organization_id", tw."worker_id", 'task', t."worksite_id", tw."worksite_task_id", tw."id", tw."pay_mode", tw."rate", tw."created_at"::date
  FROM "public"."task_workers" AS tw
  JOIN "public"."worksite_tasks" AS t ON t."id" = tw."worksite_task_id";

-- Each day keeps the rate it was worked at.
ALTER TABLE "public"."timesheets" ADD COLUMN "pay_mode" "public"."pay_mode";
ALTER TABLE "public"."timesheets" ADD COLUMN "rate" BIGINT;

-- The days already recorded take the rate in force for them: their task's,
-- else their worksite's, else the worker's own by the hour — which is what
-- the labour cost used for all of them until now.
UPDATE "public"."timesheets" AS ts
   SET "pay_mode" = tw."pay_mode", "rate" = tw."rate"
  FROM "public"."task_workers" AS tw
 WHERE ts."present" AND ts."task_id" = tw."worksite_task_id" AND ts."worker_id" = tw."worker_id";

UPDATE "public"."timesheets" AS ts
   SET "pay_mode" = ww."pay_mode", "rate" = ww."rate"
  FROM "public"."worksite_workers" AS ww
 WHERE ts."present" AND ts."rate" IS NULL
   AND ts."worksite_id" = ww."worksite_id" AND ts."worker_id" = ww."worker_id";

UPDATE "public"."timesheets" AS ts
   SET "pay_mode" = 'hour', "rate" = w."hourly_rate"
  FROM "public"."workers" AS w
 WHERE ts."present" AND ts."rate" IS NULL AND ts."worker_id" = w."id";
