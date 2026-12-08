-- What a site used of a material, task by task (docs/25): one line per entry
-- from the phone, never a price. Cancelled or replaced, it stays, traced.
CREATE TABLE "public"."material_consumptions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "worksite_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    -- One of the two: the common catalog's, or the organization's own.
    "catalog_material_id" UUID,
    "material_id" UUID,
    "quantity" DECIMAL(14,3) NOT NULL,
    "used_on" DATE NOT NULL,
    -- The phone's key, and the print of what it sent under it.
    "client_id" UUID NOT NULL,
    "request_digest" TEXT NOT NULL,
    "recorded_by_id" UUID NOT NULL,
    "recorded_by_label" TEXT NOT NULL,
    "recorded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelled_at" TIMESTAMP(3),
    "cancelled_by_id" UUID,
    "cancelled_by_label" TEXT,
    -- The line that replaced it (`/replace`, one transaction); set with its cancellation.
    "replaced_by_id" UUID,

    CONSTRAINT "pk_material_consumptions" PRIMARY KEY ("id"),
    CONSTRAINT "ck_material_consumptions_material" CHECK (("catalog_material_id" IS NULL) <> ("material_id" IS NULL)),
    -- `CONSUMPTION_QUANTITY_MAX` (shared): above zero, a million at most.
    CONSTRAINT "ck_material_consumptions_quantity" CHECK ("quantity" > 0 AND "quantity" <= 1000000),
    CONSTRAINT "ck_material_consumptions_cancelled" CHECK (
        ("cancelled_at" IS NULL AND "cancelled_by_id" IS NULL AND "cancelled_by_label" IS NULL)
        OR ("cancelled_at" IS NOT NULL AND "cancelled_by_id" IS NOT NULL AND "cancelled_by_label" IS NOT NULL)
    ),
    -- Replaced is cancelled too.
    CONSTRAINT "ck_material_consumptions_replaced" CHECK ("replaced_by_id" IS NULL OR "cancelled_at" IS NOT NULL)
);

CREATE UNIQUE INDEX "uq_material_consumptions_organization_id_client_id" ON "public"."material_consumptions"("organization_id", "client_id");
-- Replaced once at most.
CREATE UNIQUE INDEX "uq_material_consumptions_replaced_by_id_organization_id" ON "public"."material_consumptions"("replaced_by_id", "organization_id");
CREATE INDEX "ix_material_consumptions_worksite_id_used_on" ON "public"."material_consumptions"("worksite_id", "used_on");
CREATE INDEX "ix_material_consumptions_task_id" ON "public"."material_consumptions"("task_id");
CREATE INDEX "ix_material_consumptions_catalog_material_id" ON "public"."material_consumptions"("catalog_material_id");
CREATE INDEX "ix_material_consumptions_material_id" ON "public"."material_consumptions"("material_id");

-- The task of this worksite and this company, all three together: a line never names another's.
-- Restrict: a task that carries consumptions is never deleted with them (`planHasRecords`).
ALTER TABLE "public"."material_consumptions" ADD CONSTRAINT "fk_material_consumptions_worksite_tasks"
    FOREIGN KEY ("task_id", "organization_id", "worksite_id") REFERENCES "public"."worksite_tasks"("id", "organization_id", "worksite_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."material_consumptions" ADD CONSTRAINT "fk_material_consumptions_catalog_materials"
    FOREIGN KEY ("catalog_material_id") REFERENCES "public"."catalog_materials"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- A material of the same company: added on materials for it, as on workers for the reimbursements.
CREATE UNIQUE INDEX "uq_materials_id_organization_id" ON "public"."materials"("id", "organization_id");
ALTER TABLE "public"."material_consumptions" ADD CONSTRAINT "fk_material_consumptions_materials"
    FOREIGN KEY ("material_id", "organization_id") REFERENCES "public"."materials"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- The line replacing it: of the same company. NO ACTION, checked at the end of
-- the statement: the demonstration's purge deletes a line and its replacement
-- in one statement, whatever the order of the rows.
CREATE UNIQUE INDEX "uq_material_consumptions_id_organization_id" ON "public"."material_consumptions"("id", "organization_id");
ALTER TABLE "public"."material_consumptions" ADD CONSTRAINT "fk_material_consumptions_replaced_by"
    FOREIGN KEY ("replaced_by_id", "organization_id") REFERENCES "public"."material_consumptions"("id", "organization_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- Never changed but by its cancellation, once, with the line replacing it if any.
CREATE FUNCTION "public"."material_consumption_frozen"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- Only the demonstration's purge deletes one.
    IF "public"."purging_organization"(OLD."organization_id") THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'material_consumptions are never deleted' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD."cancelled_at" IS NOT NULL
     OR (NEW."id", NEW."organization_id", NEW."worksite_id", NEW."task_id", NEW."catalog_material_id", NEW."material_id", NEW."quantity", NEW."used_on",
         NEW."client_id", NEW."request_digest", NEW."recorded_by_id", NEW."recorded_by_label", NEW."recorded_at")
        IS DISTINCT FROM
        (OLD."id", OLD."organization_id", OLD."worksite_id", OLD."task_id", OLD."catalog_material_id", OLD."material_id", OLD."quantity", OLD."used_on",
         OLD."client_id", OLD."request_digest", OLD."recorded_by_id", OLD."recorded_by_label", OLD."recorded_at") THEN
    RAISE EXCEPTION 'a material_consumption is only ever cancelled, once' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "tg_material_consumptions_frozen"
    BEFORE UPDATE OR DELETE ON "public"."material_consumptions"
    FOR EACH ROW EXECUTE FUNCTION "public"."material_consumption_frozen"();

-- The base profiles get what ROLE_PERMISSIONS now gives their role (docs/25 §3).
UPDATE "public"."access_profiles"
SET "permissions" = array_append("permissions", 'consumption:record'), "updated_at" = CURRENT_TIMESTAMP
WHERE "base_key" IN ('site_manager', 'foreman') AND NOT ('consumption:record' = ANY("permissions"));
