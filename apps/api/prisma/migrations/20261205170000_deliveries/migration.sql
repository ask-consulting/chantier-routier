-- Partly delivered, an order is no longer cancelled but closed: what came
-- stays on record, the rest is no longer expected.
ALTER TYPE "public"."purchase_order_status" ADD VALUE 'closed';
ALTER TABLE "public"."purchase_orders" ADD COLUMN "closed_at" TIMESTAMP(3),
ADD COLUMN "closed_by_id" UUID,
ADD COLUMN "close_reason" TEXT;

-- What arrived on site against a purchase order, counted by whoever received
-- it, line by line. Quantities only: prices stay on the order.
CREATE TABLE "public"."deliveries" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "worksite_id" UUID NOT NULL,
    "purchase_order_id" UUID NOT NULL,
    "delivered_on" DATE NOT NULL,
    "note_number" TEXT,
    "notes" TEXT,
    "received_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pk_deliveries" PRIMARY KEY ("id")
);

CREATE TABLE "public"."delivery_lines" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "delivery_id" UUID NOT NULL,
    "purchase_order_line_id" UUID NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,

    CONSTRAINT "pk_delivery_lines" PRIMARY KEY ("id"),
    CONSTRAINT "ck_delivery_lines_quantity_positive" CHECK ("quantity" > 0)
);

CREATE INDEX "ix_deliveries_organization_id" ON "public"."deliveries"("organization_id");
CREATE INDEX "ix_deliveries_worksite_id" ON "public"."deliveries"("worksite_id");
CREATE INDEX "ix_deliveries_purchase_order_id" ON "public"."deliveries"("purchase_order_id");
CREATE INDEX "ix_delivery_lines_organization_id" ON "public"."delivery_lines"("organization_id");
CREATE INDEX "ix_delivery_lines_purchase_order_line_id" ON "public"."delivery_lines"("purchase_order_line_id");
CREATE UNIQUE INDEX "uq_delivery_lines_delivery_id_purchase_order_line_id" ON "public"."delivery_lines"("delivery_id", "purchase_order_line_id");

ALTER TABLE "public"."deliveries" ADD CONSTRAINT "fk_deliveries_worksites" FOREIGN KEY ("worksite_id") REFERENCES "public"."worksites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."deliveries" ADD CONSTRAINT "fk_deliveries_purchase_orders" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."delivery_lines" ADD CONSTRAINT "fk_delivery_lines_deliveries" FOREIGN KEY ("delivery_id") REFERENCES "public"."deliveries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "public"."delivery_lines" ADD CONSTRAINT "fk_delivery_lines_purchase_order_lines" FOREIGN KEY ("purchase_order_line_id") REFERENCES "public"."purchase_order_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The base profiles get what ROLE_PERMISSIONS now gives their role.
UPDATE "public"."access_profiles"
SET "permissions" = array_append("permissions", 'delivery:record'), "updated_at" = CURRENT_TIMESTAMP
WHERE "base_key" IN ('site_manager', 'foreman') AND NOT ('delivery:record' = ANY("permissions"));
