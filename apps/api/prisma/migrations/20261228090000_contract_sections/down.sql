ALTER TABLE "public"."contract_items" DROP CONSTRAINT IF EXISTS "fk_contract_items_contract_sections";
DROP INDEX IF EXISTS "public"."ix_contract_items_section_id";
ALTER TABLE "public"."contract_items" DROP COLUMN IF EXISTS "section_id";
DROP TABLE IF EXISTS "public"."contract_sections";
