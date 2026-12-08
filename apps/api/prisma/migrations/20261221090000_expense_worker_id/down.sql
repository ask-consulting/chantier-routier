-- Run by hand only, to undo 20261221090000_expense_worker_id.
DROP INDEX IF EXISTS "public"."ix_expenses_worker_id";
ALTER TABLE "public"."expenses" DROP CONSTRAINT IF EXISTS "fk_expenses_workers";
ALTER TABLE "public"."expenses" DROP COLUMN IF EXISTS "worker_id";
