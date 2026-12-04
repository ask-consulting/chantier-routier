-- A person who already has an account elsewhere is invited under the name the
-- inviting company typed (PR 2b). Until they join, that company sees this name
-- and language — never the person's own, which would tell it they exist
-- elsewhere. Null for every other account.
ALTER TABLE "identity"."app_users"
  ADD COLUMN "invited_first_name" TEXT,
  ADD COLUMN "invited_last_name" TEXT,
  ADD COLUMN "invited_locale" "identity"."user_locale";
