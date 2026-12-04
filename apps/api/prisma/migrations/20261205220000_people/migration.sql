-- A person, apart from their accounts (docs/02 §3.17, PR 2a). The person signs
-- in — email and password — and owns their name and language; an account is
-- that person in one company (`app_users`): role, kind, activation, accesses.
-- Today every person has exactly one account, and keeps its id: `people.id` is
-- the id of the account it came from, so this migration can be undone as long
-- as nobody has a second account (see the PR for the reverse).

-- Emails are unique whatever their case. Two accounts differing only by case
-- would become one person: refuse, and say so, rather than merge them blindly.
DO $$
BEGIN
  IF EXISTS (
    SELECT lower(email) FROM "identity"."app_users" GROUP BY lower(email) HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Two accounts share an email address that differs only in case. Rename or merge them, then run this migration again.';
  END IF;
END $$;

CREATE EXTENSION IF NOT EXISTS citext;

CREATE TABLE "identity"."people" (
    "id" UUID NOT NULL,
    "email" CITEXT NOT NULL,
    "password_hash" TEXT,
    "first_name" TEXT NOT NULL,
    "last_name" TEXT NOT NULL,
    "locale" "identity"."user_locale" NOT NULL DEFAULT 'fr',
    "last_login_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pk_people" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "uq_people_email" ON "identity"."people"("email");
-- The accounts list is sorted by last name, through the join.
CREATE INDEX "ix_people_last_name" ON "identity"."people"("last_name");

INSERT INTO "identity"."people" ("id", "email", "password_hash", "first_name", "last_name", "locale", "last_login_at", "created_at", "updated_at")
SELECT "id", lower("email"), "password_hash", "first_name", "last_name", "locale", "last_login_at", "created_at", "updated_at"
FROM "identity"."app_users";

ALTER TABLE "identity"."app_users" ADD COLUMN "person_id" UUID;
UPDATE "identity"."app_users" SET "person_id" = "id";
ALTER TABLE "identity"."app_users" ALTER COLUMN "person_id" SET NOT NULL;

-- One account per person and company.
CREATE UNIQUE INDEX "uq_app_users_person_id_organization_id" ON "identity"."app_users"("person_id", "organization_id");
ALTER TABLE "identity"."app_users" ADD CONSTRAINT "fk_app_users_people" FOREIGN KEY ("person_id") REFERENCES "identity"."people"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

DROP INDEX "identity"."uq_app_users_email";
ALTER TABLE "identity"."app_users"
DROP COLUMN "email",
DROP COLUMN "password_hash",
DROP COLUMN "first_name",
DROP COLUMN "last_name",
DROP COLUMN "locale",
DROP COLUMN "last_login_at";
