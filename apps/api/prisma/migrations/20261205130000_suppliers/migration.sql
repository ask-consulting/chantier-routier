-- Who the company buys its materials from. Known to the whole company, like
-- clients; removed by deleted_at, never a real delete.
CREATE TABLE "public"."suppliers" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "tax_id" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "address" TEXT,
    "notes" TEXT,
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pk_suppliers" PRIMARY KEY ("id")
);

CREATE INDEX "ix_suppliers_organization_id" ON "public"."suppliers"("organization_id");

-- Not expressible in schema.prisma: the matricule fiscal is normalized on write,
-- so a plain comparison is enough, among the current suppliers that have one.
CREATE UNIQUE INDEX "uq_suppliers_organization_id_tax_id" ON "public"."suppliers"("organization_id", "tax_id")
  WHERE "tax_id" IS NOT NULL AND "deleted_at" IS NULL;

-- The base profiles get what ROLE_PERMISSIONS now gives their role. The
-- administrator's holds everything already; custom profiles are left as made.
UPDATE "public"."access_profiles"
SET "permissions" = array_cat("permissions", ARRAY['supplier:read', 'supplier:manage']), "updated_at" = CURRENT_TIMESTAMP
WHERE "base_key" = 'site_manager' AND NOT ('supplier:read' = ANY("permissions"));

UPDATE "public"."access_profiles"
SET "permissions" = array_append("permissions", 'supplier:read'), "updated_at" = CURRENT_TIMESTAMP
WHERE "base_key" = 'foreman' AND NOT ('supplier:read' = ANY("permissions"));
