-- An account is joined when the person accepted it (PR 2b). Until then it is an
-- invitation: not usable, even for a person who already signs in elsewhere.
ALTER TABLE "identity"."app_users" ADD COLUMN "joined_at" TIMESTAMP(3);
-- The last sign-in to, or switch to, this account: signing in opens the latest usable one.
ALTER TABLE "identity"."app_users" ADD COLUMN "last_used_at" TIMESTAMP(3);

-- Every account already in use has joined: the person set a password for it.
-- An invitation still outstanding (no password yet) stays null, and is
-- joined by its acceptance — as it would have been.
UPDATE "identity"."app_users" AS u
SET "joined_at" = COALESCE(p."last_login_at", u."created_at"), "last_used_at" = p."last_login_at"
FROM "identity"."people" AS p
WHERE p."id" = u."person_id" AND p."password_hash" IS NOT NULL;
