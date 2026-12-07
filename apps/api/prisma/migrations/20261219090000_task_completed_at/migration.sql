-- When a task was done (docs/21): the day its lump sum falls due. Provisional
-- decision of the tech lead: a task « validated » is a task at 100 %. The
-- column belongs to the trigger below, whatever writes the progress — an entry,
-- the quantities, a control (a refusal sets it back to 0, so the date goes).
ALTER TABLE "public"."worksite_tasks" ADD COLUMN "completed_at" TIMESTAMP(3);

-- The tasks already done: an approximate date, never null, or their lump sum
-- would never be paid. The latest accepted control — at its reception, as
-- the trigger dates a control from now on — else the latest quantity entered,
-- else the row's last write.
UPDATE "public"."worksite_tasks" AS t
SET "completed_at" = COALESCE(
    (SELECT max(c."received_at") FROM "public"."control_checks" AS c WHERE c."task_id" = t."id" AND c."result" = 'accepted'),
    (SELECT max(q."created_at") FROM "public"."quantity_entries" AS q
        JOIN "public"."task_contract_items" AS s ON s."id" = q."task_contract_item_id"
        WHERE s."task_id" = t."id"),
    t."updated_at")
WHERE t."progress" >= 100;

-- Reaching 100 dates it, once: staying at 100 keeps the first date. Below
-- 100, no date. A lump sum already paid in a closed month does not move when
-- the task goes back down: the closed month's frozen lines hold it (docs/21).
CREATE FUNCTION "public"."worksite_tasks_completed_at"() RETURNS trigger AS $$
BEGIN
    IF NEW."progress" < 100 THEN
        NEW."completed_at" := NULL;
    ELSIF TG_OP = 'UPDATE' AND OLD."progress" >= 100 AND OLD."completed_at" IS NOT NULL THEN
        NEW."completed_at" := OLD."completed_at";
    ELSE
        NEW."completed_at" := (now() AT TIME ZONE 'UTC');
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "tg_worksite_tasks_completed_at"
    BEFORE INSERT OR UPDATE OF "progress", "completed_at" ON "public"."worksite_tasks"
    FOR EACH ROW EXECUTE FUNCTION "public"."worksite_tasks_completed_at"();

CREATE INDEX "ix_worksite_tasks_organization_id_completed_at" ON "public"."worksite_tasks"("organization_id", "completed_at");
