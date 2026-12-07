-- A task's own quantity, for a task with no item of the schedule (docs/27):
-- price 0, never on the schedule, a statement, the cost or an export.
ALTER TYPE "public"."contract_item_origin" ADD VALUE IF NOT EXISTS 'task';

-- A lowest line with no quantities, between 1 and 99 % when the entered
-- percentage went (docs/27): kept, read-only, until linked to quantities or
-- marked done. Never set again once cleared.
ALTER TABLE "public"."worksite_tasks" ADD COLUMN "requalify" BOOLEAN NOT NULL DEFAULT false;

CREATE TYPE "public"."task_completion_kind" AS ENUM ('done', 'reopened');

-- The box « done » of a task, its whole history (docs/27): added to, never
-- changed. The task's state is its latest event; `worksite_tasks.progress` is
-- written 100 or 0 in the same transaction, so the plan, the cost and the pay
-- read as before.
CREATE TABLE "public"."task_completions" (
    "id" UUID NOT NULL,
    -- The order of the events: written under the task's lock, one after the
    -- other — a transaction's clock could run behind the one before it.
    "seq" BIGSERIAL NOT NULL,
    "organization_id" UUID NOT NULL,
    "worksite_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "kind" "public"."task_completion_kind" NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- Both null for the tasks taken over at 100 % by this migration only.
    "by_id" UUID,
    "by_label" TEXT,
    -- Reopened only: why, trimmed, `PROGRESS_REASON_MAX` (shared) at most.
    "reason" TEXT,
    -- Done only, from the phone's queue: its key and the print of what it sent.
    "client_id" UUID,
    "request_digest" TEXT,

    CONSTRAINT "pk_task_completions" PRIMARY KEY ("id"),
    CONSTRAINT "ck_task_completions_by" CHECK (("by_id" IS NULL) = ("by_label" IS NULL) AND ("by_id" IS NOT NULL OR "kind" = 'done')),
    CONSTRAINT "ck_task_completions_reason" CHECK (
        ("kind" = 'done' AND "reason" IS NULL)
        OR ("kind" = 'reopened' AND "reason" IS NOT NULL AND "reason" = btrim("reason") AND char_length("reason") BETWEEN 1 AND 500)
    ),
    CONSTRAINT "ck_task_completions_client" CHECK (
        ("client_id" IS NULL) = ("request_digest" IS NULL) AND ("client_id" IS NULL OR "kind" = 'done')
    )
);

CREATE UNIQUE INDEX "uq_task_completions_organization_id_client_id" ON "public"."task_completions"("organization_id", "client_id");
CREATE UNIQUE INDEX "uq_task_completions_seq" ON "public"."task_completions"("seq");
CREATE INDEX "ix_task_completions_organization_id" ON "public"."task_completions"("organization_id");
CREATE INDEX "ix_task_completions_task_id_seq" ON "public"."task_completions"("task_id", "seq");

-- On the task, its company and its worksite together. The history goes with
-- the line when the plan deletes it, as its budget and its people do: marking
-- a line done does not make it a fact that holds it (provisional, docs/27).
ALTER TABLE "public"."task_completions" ADD CONSTRAINT "fk_task_completions_worksite_tasks"
    FOREIGN KEY ("task_id", "organization_id", "worksite_id") REFERENCES "public"."worksite_tasks"("id", "organization_id", "worksite_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Never changed; deleted only with its line, or by the demonstration's purge.
CREATE FUNCTION "public"."task_completion_frozen"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF "public"."purging_organization"(OLD."organization_id")
       OR NOT EXISTS (SELECT 1 FROM "public"."worksite_tasks" WHERE "id" = OLD."task_id" AND "organization_id" = OLD."organization_id") THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'task_completions are deleted only with their task' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RAISE EXCEPTION 'a task_completion is never changed' USING ERRCODE = 'integrity_constraint_violation';
END;
$$;

CREATE TRIGGER "tg_task_completions_frozen"
    BEFORE UPDATE OR DELETE ON "public"."task_completions"
    FOR EACH ROW EXECUTE FUNCTION "public"."task_completion_frozen"();

-- Taking over (docs/27). A lowest line, not a control, with no item of the
-- schedule: at 100 % it is done — dated its `completed_at`, by no one, the
-- client writing « taken over » in the reader's language; between 1 and 99 %,
-- it is to requalify.
INSERT INTO "public"."task_completions" ("id", "organization_id", "worksite_id", "task_id", "kind", "at")
SELECT gen_random_uuid(), t."organization_id", t."worksite_id", t."id", 'done', COALESCE(t."completed_at", t."updated_at")
FROM "public"."worksite_tasks" AS t
WHERE t."progress" >= 100
  AND NOT t."is_control"
  AND NOT EXISTS (SELECT 1 FROM "public"."worksite_tasks" AS c WHERE c."parent_id" = t."id" AND c."organization_id" = t."organization_id")
  AND NOT EXISTS (SELECT 1 FROM "public"."task_contract_items" AS s WHERE s."task_id" = t."id" AND s."organization_id" = t."organization_id")
ORDER BY t."id";

UPDATE "public"."worksite_tasks" AS t
SET "requalify" = true
WHERE t."progress" BETWEEN 1 AND 99
  AND NOT t."is_control"
  AND NOT EXISTS (SELECT 1 FROM "public"."worksite_tasks" AS c WHERE c."parent_id" = t."id" AND c."organization_id" = t."organization_id")
  AND NOT EXISTS (SELECT 1 FROM "public"."task_contract_items" AS s WHERE s."task_id" = t."id" AND s."organization_id" = t."organization_id");

-- The site manager's base profile reopens; the administrator holds every right;
-- a custom profile is given it by the administrator (docs/27, provisional).
UPDATE "public"."access_profiles"
SET "permissions" = array_append("permissions", 'progress:reopen'), "updated_at" = CURRENT_TIMESTAMP
WHERE "base_key" = 'site_manager' AND NOT ('progress:reopen' = ANY("permissions"));
