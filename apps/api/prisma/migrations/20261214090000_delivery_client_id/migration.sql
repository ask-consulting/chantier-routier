-- A delivery sent again by a client that never heard the answer (a lost
-- network, a queue on the phone) carries the same key: one delivery per key
-- and company. Additive: existing rows have none, and NULLs never clash.
ALTER TABLE "public"."deliveries" ADD COLUMN "client_id" UUID;
CREATE UNIQUE INDEX "uq_deliveries_organization_id_client_id" ON "public"."deliveries"("organization_id", "client_id");
