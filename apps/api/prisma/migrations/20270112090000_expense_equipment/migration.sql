-- docs/30 section 12.4: the machine a fuel or repair expense pays.
-- Adds only. The column is new and empty, so no row there can break its CHECK.

-- What the key below points at: a machine together with its company.
CREATE UNIQUE INDEX "uq_equipment_id_organization_id" ON "public"."equipment"("id", "organization_id");

ALTER TABLE "public"."expenses" ADD COLUMN "equipment_id" UUID;
CREATE INDEX "ix_expenses_equipment_id" ON "public"."expenses"("equipment_id");

-- The company's own machine. No key to its assignment: that one is really
-- deleted or shortened, and the expense keeps its machine.
ALTER TABLE "public"."expenses" ADD CONSTRAINT "fk_expenses_equipment"
    FOREIGN KEY ("equipment_id", "organization_id") REFERENCES "public"."equipment"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."expenses" ADD CONSTRAINT "ck_expenses_equipment_type"
    CHECK ("equipment_id" IS NULL OR "type" IN ('fuel', 'repair'));
