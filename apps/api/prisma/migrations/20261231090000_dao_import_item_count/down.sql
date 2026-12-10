ALTER TABLE "public"."dao_imports" DROP CONSTRAINT IF EXISTS "ck_dao_imports_item_count";
ALTER TABLE "public"."dao_imports" DROP COLUMN IF EXISTS "item_count";
