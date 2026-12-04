-- Purchase orders: one supplier, one worksite, lines of materials with their
-- unit, price and total frozen when the order is issued. Never deleted — a
-- mistaken order is cancelled and keeps its number.
CREATE TYPE "public"."purchase_order_status" AS ENUM ('ordered', 'cancelled');

CREATE TABLE "public"."purchase_orders" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "worksite_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "year" INTEGER NOT NULL,
    "number" INTEGER NOT NULL,
    "status" "public"."purchase_order_status" NOT NULL DEFAULT 'ordered',
    "ordered_on" DATE NOT NULL,
    "expected_on" DATE,
    "notes" TEXT,
    "created_by_id" UUID NOT NULL,
    "cancelled_at" TIMESTAMP(3),
    "cancelled_by_id" UUID,
    "cancel_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pk_purchase_orders" PRIMARY KEY ("id")
);

CREATE TABLE "public"."purchase_order_lines" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "purchase_order_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "catalog_material_id" UUID,
    "material_id" UUID,
    "unit" "public"."material_unit" NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,
    "unit_price" BIGINT NOT NULL,
    "line_total" BIGINT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pk_purchase_order_lines" PRIMARY KEY ("id"),
    -- Exactly one material: from the catalog, or one of the company's own.
    CONSTRAINT "ck_purchase_order_lines_one_material" CHECK (("catalog_material_id" IS NULL) <> ("material_id" IS NULL)),
    CONSTRAINT "ck_purchase_order_lines_quantity_positive" CHECK ("quantity" > 0),
    CONSTRAINT "ck_purchase_order_lines_unit_price_not_negative" CHECK ("unit_price" >= 0)
);

-- The last number given, per company and year. Bumped inside the order's
-- transaction by a single INSERT … ON CONFLICT DO UPDATE … RETURNING.
CREATE TABLE "public"."purchase_order_counters" (
    "organization_id" UUID NOT NULL,
    "year" INTEGER NOT NULL,
    "last" INTEGER NOT NULL,

    CONSTRAINT "pk_purchase_order_counters" PRIMARY KEY ("organization_id","year")
);

CREATE INDEX "ix_purchase_orders_worksite_id" ON "public"."purchase_orders"("worksite_id");
CREATE INDEX "ix_purchase_orders_supplier_id" ON "public"."purchase_orders"("supplier_id");
-- No ix_purchase_orders_organization_id (docs/10): this unique index starts
-- with organization_id and serves the tenant filter as well.
CREATE UNIQUE INDEX "uq_purchase_orders_organization_id_year_number" ON "public"."purchase_orders"("organization_id", "year", "number");
CREATE INDEX "ix_purchase_order_lines_organization_id" ON "public"."purchase_order_lines"("organization_id");
CREATE INDEX "ix_purchase_order_lines_catalog_material_id" ON "public"."purchase_order_lines"("catalog_material_id");
CREATE INDEX "ix_purchase_order_lines_material_id" ON "public"."purchase_order_lines"("material_id");
CREATE UNIQUE INDEX "uq_purchase_order_lines_purchase_order_id_position" ON "public"."purchase_order_lines"("purchase_order_id", "position");

ALTER TABLE "public"."purchase_orders" ADD CONSTRAINT "fk_purchase_orders_worksites" FOREIGN KEY ("worksite_id") REFERENCES "public"."worksites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."purchase_orders" ADD CONSTRAINT "fk_purchase_orders_suppliers" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."purchase_order_lines" ADD CONSTRAINT "fk_purchase_order_lines_purchase_orders" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "public"."purchase_order_lines" ADD CONSTRAINT "fk_purchase_order_lines_catalog_materials" FOREIGN KEY ("catalog_material_id") REFERENCES "public"."catalog_materials"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "public"."purchase_order_lines" ADD CONSTRAINT "fk_purchase_order_lines_materials" FOREIGN KEY ("material_id") REFERENCES "public"."materials"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- The base profiles get what ROLE_PERMISSIONS now gives their role.
UPDATE "public"."access_profiles"
SET "permissions" = array_cat("permissions", ARRAY['purchase:read', 'purchase:order']), "updated_at" = CURRENT_TIMESTAMP
WHERE "base_key" = 'site_manager' AND NOT ('purchase:read' = ANY("permissions"));

UPDATE "public"."access_profiles"
SET "permissions" = array_append("permissions", 'purchase:read'), "updated_at" = CURRENT_TIMESTAMP
WHERE "base_key" = 'foreman' AND NOT ('purchase:read' = ANY("permissions"));
