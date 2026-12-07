-- A quantity sent from a phone's queue is recorded once, however many times it
-- is sent (docs/05, step 7): the entry's key, made on the phone, unique in its
-- company, and what the request said (its digest), to tell the same request
-- sent again from another one under the same key. Both null on the entries
-- from before, and on those sent without a key: NULLs never clash in a unique
-- index, as on `expenses` and `deliveries`.
ALTER TABLE "public"."quantity_entries" ADD COLUMN "client_id" UUID;
ALTER TABLE "public"."quantity_entries" ADD COLUMN "request_digest" TEXT;

CREATE UNIQUE INDEX "uq_quantity_entries_organization_id_client_id" ON "public"."quantity_entries"("organization_id", "client_id");
