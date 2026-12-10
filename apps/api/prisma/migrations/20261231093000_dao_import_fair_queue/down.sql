ALTER TABLE "public"."dao_imports"
    DROP COLUMN "lease_id",
    DROP COLUMN "claimed_at",
    DROP COLUMN "queued_at",
    DROP COLUMN "read_agains";
