-- A recorded quantity is corrected, or cancelled to 0, with a reason; the
-- correction keeps what it said before (as timesheet_corrections does).
CREATE TABLE "public"."quantity_corrections" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "quantity_entry_id" UUID NOT NULL,
    "corrected_by_id" UUID NOT NULL,
    "corrected_by_label" TEXT NOT NULL,
    "previous_done_on" DATE NOT NULL,
    "previous_quantity" DECIMAL(14,3) NOT NULL,
    "previous_pk_start_m" INTEGER,
    "previous_pk_end_m" INTEGER,
    "done_on" DATE NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,
    "pk_start_m" INTEGER,
    "pk_end_m" INTEGER,
    "reason" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pk_quantity_corrections" PRIMARY KEY ("id"),
    CONSTRAINT "ck_quantity_corrections_quantity" CHECK ("quantity" >= 0),
    CONSTRAINT "ck_quantity_corrections_reason" CHECK (length(btrim("reason")) > 0),
    CONSTRAINT "ck_quantity_corrections_pk_both_or_none" CHECK (("pk_start_m" IS NULL) = ("pk_end_m" IS NULL)),
    CONSTRAINT "ck_quantity_corrections_pk_order" CHECK ("pk_start_m" IS NULL OR ("pk_start_m" >= 0 AND "pk_end_m" >= "pk_start_m"))
);

CREATE INDEX "ix_quantity_corrections_organization_id" ON "public"."quantity_corrections"("organization_id");
CREATE INDEX "ix_quantity_corrections_quantity_entry_id" ON "public"."quantity_corrections"("quantity_entry_id");

ALTER TABLE "public"."quantity_corrections" ADD CONSTRAINT "fk_quantity_corrections_quantity_entries" FOREIGN KEY ("quantity_entry_id") REFERENCES "public"."quantity_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A cancelled entry stays, at 0: what was recorded, and that it was undone.
-- A new entry is still above 0 — the request and the domain refuse 0.
ALTER TABLE "public"."quantity_entries" DROP CONSTRAINT "ck_quantity_entries_quantity_positive";
ALTER TABLE "public"."quantity_entries" ADD CONSTRAINT "ck_quantity_entries_quantity_not_negative" CHECK ("quantity" >= 0);

-- The base profile gets what ROLE_PERMISSIONS now gives its role.
UPDATE "public"."access_profiles"
SET "permissions" = array_append("permissions", 'quantity:correct'), "updated_at" = CURRENT_TIMESTAMP
WHERE "base_key" = 'site_manager' AND NOT ('quantity:correct' = ANY("permissions"));
