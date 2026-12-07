UPDATE "public"."access_profiles"
SET "permissions" = array_remove("permissions", 'consumption:record'), "updated_at" = CURRENT_TIMESTAMP
WHERE "base_key" IN ('site_manager', 'foreman');
DROP TABLE IF EXISTS "public"."material_consumptions";
DROP FUNCTION IF EXISTS "public"."material_consumption_frozen"();
DROP INDEX IF EXISTS "public"."uq_materials_id_organization_id";
