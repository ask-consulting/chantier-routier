-- The line of drafts, fair between companies (docs/29).
-- lease_id names the reading holding a draft: one whose lease ran out writes nothing.
-- claimed_at is a company's turn, queued_at a draft's place in it, read_agains the « Relire » done.
ALTER TABLE "public"."dao_imports"
    ADD COLUMN "lease_id" UUID,
    ADD COLUMN "claimed_at" TIMESTAMP(3),
    ADD COLUMN "queued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ADD COLUMN "read_agains" INTEGER NOT NULL DEFAULT 0;
