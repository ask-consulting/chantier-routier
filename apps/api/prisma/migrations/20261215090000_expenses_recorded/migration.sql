-- Expenses recorded from the worksite (docs/02 §3.8). The table existed for the
-- cost model only, hanging off its worksite: it now carries its company, so the
-- tenant filter covers it like every business table (docs/09), and what an
-- entry from the phone needs — who paid, the receipt, the task, its key —
-- and its cancellation.

ALTER TYPE "public"."expense_type" ADD VALUE IF NOT EXISTS 'fuel';
ALTER TYPE "public"."expense_type" ADD VALUE IF NOT EXISTS 'rental';
ALTER TYPE "public"."expense_type" ADD VALUE IF NOT EXISTS 'advance';
ALTER TYPE "public"."expense_type" ADD VALUE IF NOT EXISTS 'repair';

CREATE TYPE "public"."expense_paid_from" AS ENUM ('worksite_cash', 'company', 'own_pocket');

ALTER TABLE "public"."expenses"
  ADD COLUMN "organization_id" UUID,
  ADD COLUMN "paid_from" "public"."expense_paid_from",
  ADD COLUMN "task_id" UUID,
  ADD COLUMN "receipt_file_id" UUID,
  ADD COLUMN "client_id" UUID,
  ADD COLUMN "recorded_by_id" UUID,
  ADD COLUMN "recorded_by_label" TEXT,
  ADD COLUMN "cancelled_at" TIMESTAMP(3),
  ADD COLUMN "cancelled_by_id" UUID,
  ADD COLUMN "cancelled_by_label" TEXT,
  ADD COLUMN "cancel_reason" TEXT;

-- Filled for the rows already there: the company is their worksite's; who
-- paid is not known, the company's account is the safe reading. Then
-- required. No default is given: nothing writes this table before this
-- release, so no instance still running the previous code can miss them.
UPDATE "public"."expenses" e
SET "organization_id" = w."organization_id"
FROM "public"."worksites" w
WHERE w."id" = e."worksite_id" AND e."organization_id" IS NULL;
UPDATE "public"."expenses" SET "paid_from" = 'company' WHERE "paid_from" IS NULL;

ALTER TABLE "public"."expenses" ALTER COLUMN "organization_id" SET NOT NULL;
ALTER TABLE "public"."expenses" ALTER COLUMN "paid_from" SET NOT NULL;
-- A label was required by the cost model; an entry from the phone may have none.
ALTER TABLE "public"."expenses" ALTER COLUMN "label" DROP NOT NULL;

-- An amount in whole millimes, above zero, at most 1,000,000 TND
-- (EXPENSE_AMOUNT_MAX). Nothing wrote this table before: a row out of bounds
-- would be an anomaly to look at, never something to change silently, so the
-- migration stops and names how many.
DO $$
DECLARE
  outside BIGINT;
BEGIN
  SELECT count(*) INTO outside FROM "public"."expenses" WHERE "amount" <= 0 OR "amount" > 1000000000;
  IF outside > 0 THEN
    RAISE EXCEPTION 'expenses: % row(s) with an amount out of (0, 1000000000] millimes; look at them before this migration', outside;
  END IF;
END $$;
ALTER TABLE "public"."expenses"
  ADD CONSTRAINT "ck_expenses_amount" CHECK ("amount" > 0 AND "amount" <= 1000000000);

CREATE INDEX "ix_expenses_organization_id" ON "public"."expenses"("organization_id");
CREATE INDEX "ix_expenses_task_id" ON "public"."expenses"("task_id");
CREATE UNIQUE INDEX "uq_expenses_receipt_file_id" ON "public"."expenses"("receipt_file_id");
CREATE UNIQUE INDEX "uq_expenses_organization_id_client_id" ON "public"."expenses"("organization_id", "client_id");

ALTER TABLE "public"."expenses" ADD CONSTRAINT "fk_expenses_worksite_tasks"
  FOREIGN KEY ("task_id") REFERENCES "public"."worksite_tasks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."expenses" ADD CONSTRAINT "fk_expenses_files"
  FOREIGN KEY ("receipt_file_id") REFERENCES "public"."files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
