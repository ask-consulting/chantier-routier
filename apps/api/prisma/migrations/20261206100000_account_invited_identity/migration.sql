-- A person who already has an account elsewhere is invited under the name the
-- inviting company typed (PR 2b). Until they join, that company sees this name
-- and language — never the person's own, which would tell it they exist
-- elsewhere. Null for every other account.
ALTER TABLE "identity"."app_users"
  ADD COLUMN "invited_first_name" TEXT,
  ADD COLUMN "invited_last_name" TEXT,
  ADD COLUMN "invited_locale" "identity"."user_locale";

-- Every invitation still open gets the name it was sent under: a rename by
-- its company then changes this name only, never the person.
UPDATE "identity"."app_users" AS u
SET "invited_first_name" = p."first_name",
    "invited_last_name" = p."last_name",
    "invited_locale" = p."locale"
FROM "identity"."people" AS p
WHERE p."id" = u."person_id" AND u."joined_at" IS NULL;
