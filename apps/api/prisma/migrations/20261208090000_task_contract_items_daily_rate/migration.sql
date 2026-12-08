-- How much of its item a task's crew does in a day, in the item's unit (m3
-- a day, tonnes a day, metres a day): with the planned quantity, it gives the
-- task's duration (quantity ÷ rate). Optional; positive when given.
ALTER TABLE "public"."task_contract_items"
    ADD COLUMN "daily_rate" DECIMAL(14,3),
    ADD CONSTRAINT "ck_task_contract_items_daily_rate_positive"
        CHECK ("daily_rate" IS NULL OR "daily_rate" > 0);
