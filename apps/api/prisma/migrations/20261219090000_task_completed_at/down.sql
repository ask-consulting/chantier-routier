-- By hand only: Prisma never runs this file. Undoes migration.sql — the
-- trigger and its function first, then the column (its index goes with it).
DROP TRIGGER IF EXISTS "tg_worksite_tasks_completed_at" ON "public"."worksite_tasks";
DROP FUNCTION IF EXISTS "public"."worksite_tasks_completed_at"();
ALTER TABLE "public"."worksite_tasks" DROP COLUMN IF EXISTS "completed_at";
