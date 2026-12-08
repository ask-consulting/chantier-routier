UPDATE "public"."access_profiles"
SET "permissions" = array_remove("permissions", 'progress:reopen'), "updated_at" = CURRENT_TIMESTAMP
WHERE "base_key" = 'site_manager';
DROP TABLE IF EXISTS "public"."task_completions";
DROP FUNCTION IF EXISTS "public"."task_completion_frozen"();
DROP TYPE IF EXISTS "public"."task_completion_kind";
ALTER TABLE "public"."worksite_tasks" DROP COLUMN IF EXISTS "requalify";
-- The value 'task' of contract_item_origin stays: Postgres removes no value from an enum.
