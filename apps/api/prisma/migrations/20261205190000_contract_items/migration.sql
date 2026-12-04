-- The contract schedule of a worksite (bordereau des prix, détail
-- quantitatif), and the share of each item given to the planning's tasks.
-- docs/02 §1 rule 6 and §3.14: the contract gives the quantities.
CREATE TYPE "public"."contract_item_origin" AS ENUM ('contract', 'amendment');

CREATE TABLE "public"."contract_items" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "worksite_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "unit_price" BIGINT NOT NULL,
    "contract_quantity" DECIMAL(14,3) NOT NULL,
    "origin" "public"."contract_item_origin" NOT NULL DEFAULT 'contract',
    "position" INTEGER NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pk_contract_items" PRIMARY KEY ("id"),
    CONSTRAINT "ck_contract_items_unit_price_not_negative" CHECK ("unit_price" >= 0),
    CONSTRAINT "ck_contract_items_contract_quantity_not_negative" CHECK ("contract_quantity" >= 0)
);

CREATE TABLE "public"."task_contract_items" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "contract_item_id" UUID NOT NULL,
    "planned_quantity" DECIMAL(14,3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pk_task_contract_items" PRIMARY KEY ("id"),
    CONSTRAINT "ck_task_contract_items_planned_quantity_not_negative" CHECK ("planned_quantity" >= 0)
);

CREATE INDEX "ix_contract_items_organization_id" ON "public"."contract_items"("organization_id");
CREATE INDEX "ix_contract_items_worksite_id" ON "public"."contract_items"("worksite_id");
-- Two current items of one worksite never share a number; a deleted one frees it.
CREATE UNIQUE INDEX "uq_contract_items_worksite_id_number" ON "public"."contract_items"("worksite_id", "number")
  WHERE "deleted_at" IS NULL;
CREATE INDEX "ix_task_contract_items_organization_id" ON "public"."task_contract_items"("organization_id");
CREATE INDEX "ix_task_contract_items_contract_item_id" ON "public"."task_contract_items"("contract_item_id");
CREATE UNIQUE INDEX "uq_task_contract_items_task_id_contract_item_id" ON "public"."task_contract_items"("task_id", "contract_item_id");

ALTER TABLE "public"."contract_items" ADD CONSTRAINT "fk_contract_items_worksites" FOREIGN KEY ("worksite_id") REFERENCES "public"."worksites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- Restrict: deleting a planning never drops what the contract says its tasks are for.
ALTER TABLE "public"."task_contract_items" ADD CONSTRAINT "fk_task_contract_items_worksite_tasks" FOREIGN KEY ("task_id") REFERENCES "public"."worksite_tasks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."task_contract_items" ADD CONSTRAINT "fk_task_contract_items_contract_items" FOREIGN KEY ("contract_item_id") REFERENCES "public"."contract_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The base profiles get what ROLE_PERMISSIONS now gives their role.
UPDATE "public"."access_profiles"
SET "permissions" = array_cat("permissions", ARRAY['contract:read', 'contract:manage']), "updated_at" = CURRENT_TIMESTAMP
WHERE "base_key" = 'site_manager' AND NOT ('contract:read' = ANY("permissions"));

UPDATE "public"."access_profiles"
SET "permissions" = array_append("permissions", 'contract:read'), "updated_at" = CURRENT_TIMESTAMP
WHERE "base_key" = 'foreman' AND NOT ('contract:read' = ANY("permissions"));
