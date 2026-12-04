-- The schedule's bounds (packages/shared, contract-rules.ts): any quantity at
-- any price is then worth a whole number of millimes JavaScript adds exactly,
-- 10 000 000 × 900 000 000 millimes staying under 2^53.
--
-- A figure already past them is not changed blindly: the migration stops and
-- says which, to be corrected by hand before it runs again.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "public"."contract_items" WHERE "contract_quantity" > 10000000 OR "unit_price" > 900000000) THEN
    RAISE EXCEPTION 'A contract item exceeds the schedule''s bounds (quantity 10 000 000, unit price 900 000 000 millimes). Correct it, then run this migration again.';
  END IF;
  IF EXISTS (SELECT 1 FROM "public"."task_contract_items" WHERE "planned_quantity" > 10000000) THEN
    RAISE EXCEPTION 'A task''s share of a contract item exceeds 10 000 000. Correct it, then run this migration again.';
  END IF;
END $$;

ALTER TABLE "public"."contract_items"
  ADD CONSTRAINT "ck_contract_items_contract_quantity_max" CHECK ("contract_quantity" <= 10000000),
  ADD CONSTRAINT "ck_contract_items_unit_price_max" CHECK ("unit_price" <= 900000000);

ALTER TABLE "public"."task_contract_items"
  ADD CONSTRAINT "ck_task_contract_items_planned_quantity_max" CHECK ("planned_quantity" <= 10000000);
