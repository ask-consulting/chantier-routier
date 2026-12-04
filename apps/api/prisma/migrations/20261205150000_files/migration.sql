-- Files sent to a worksite: photos of delivery notes, schedules of prices, plans.
-- The bytes are in object storage; this is what the API knows of them.
CREATE TABLE "public"."files" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "worksite_id" UUID NOT NULL,
    "storage_key" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "original_name" TEXT NOT NULL,
    "uploaded_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pk_files" PRIMARY KEY ("id"),
    CONSTRAINT "ck_files_size" CHECK ("size" > 0)
);

CREATE UNIQUE INDEX "uq_files_storage_key" ON "public"."files"("storage_key");
CREATE INDEX "ix_files_organization_id" ON "public"."files"("organization_id");
CREATE INDEX "ix_files_worksite_id" ON "public"."files"("worksite_id");

ALTER TABLE "public"."files" ADD CONSTRAINT "fk_files_worksites" FOREIGN KEY ("worksite_id") REFERENCES "public"."worksites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Sending a file is a permission of its own: reading a worksite is not enough
-- to fill its storage. The project lead and the foreman had it in practice;
-- their base profiles get it. The administrator's holds everything already.
UPDATE "public"."access_profiles"
SET "permissions" = array_append("permissions", 'file:upload'), "updated_at" = CURRENT_TIMESTAMP
WHERE "base_key" IN ('site_manager', 'foreman') AND NOT ('file:upload' = ANY("permissions"));
