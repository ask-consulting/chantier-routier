-- The quantities done on the site, day by day, on a task's share of a
-- contract item, with their stretch of road (docs/02 §1 rules 6 and 7).
CREATE TABLE "public"."quantity_entries" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "worksite_id" UUID NOT NULL,
    "task_contract_item_id" UUID NOT NULL,
    "done_on" DATE NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,
    "pk_start_m" INTEGER,
    "pk_end_m" INTEGER,
    "note" TEXT,
    "entered_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pk_quantity_entries" PRIMARY KEY ("id"),
    CONSTRAINT "ck_quantity_entries_quantity_positive" CHECK ("quantity" > 0),
    -- A stretch has both ends, or the entry has no stretch.
    CONSTRAINT "ck_quantity_entries_pk_both_or_none" CHECK (("pk_start_m" IS NULL) = ("pk_end_m" IS NULL)),
    CONSTRAINT "ck_quantity_entries_pk_order" CHECK ("pk_start_m" IS NULL OR ("pk_start_m" >= 0 AND "pk_end_m" >= "pk_start_m"))
);

CREATE INDEX "ix_quantity_entries_organization_id" ON "public"."quantity_entries"("organization_id");
CREATE INDEX "ix_quantity_entries_worksite_id_done_on" ON "public"."quantity_entries"("worksite_id", "done_on");
CREATE INDEX "ix_quantity_entries_task_contract_item_id" ON "public"."quantity_entries"("task_contract_item_id");

ALTER TABLE "public"."quantity_entries" ADD CONSTRAINT "fk_quantity_entries_worksites" FOREIGN KEY ("worksite_id") REFERENCES "public"."worksites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- Restrict: a share that carries quantities is never dropped with them.
ALTER TABLE "public"."quantity_entries" ADD CONSTRAINT "fk_quantity_entries_task_contract_items" FOREIGN KEY ("task_contract_item_id") REFERENCES "public"."task_contract_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The base profiles get what ROLE_PERMISSIONS now gives their role.
UPDATE "public"."access_profiles"
SET "permissions" = array_append("permissions", 'quantity:record'), "updated_at" = CURRENT_TIMESTAMP
WHERE "base_key" IN ('site_manager', 'foreman') AND NOT ('quantity:record' = ANY("permissions"));
