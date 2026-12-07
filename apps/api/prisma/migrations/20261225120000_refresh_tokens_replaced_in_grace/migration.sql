-- Replaced by a renewal within the grace on behalf of another token presented,
-- never served itself. Every existing replacement was a rotation: false.
ALTER TABLE "identity"."refresh_tokens" ADD COLUMN "replaced_in_grace" BOOLEAN NOT NULL DEFAULT false;
