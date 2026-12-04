-- Outside parties (docs/02 §3.17): the client, the engineer, the inspection
-- office, the laboratory. An account of the company that invites them, on the
-- worksites it names; never paid, never timed. Every existing account is staff.
CREATE TYPE "identity"."user_kind" AS ENUM ('staff', 'external');
CREATE TYPE "identity"."external_role" AS ENUM ('owner', 'engineer', 'inspector', 'laboratory');

ALTER TABLE "identity"."app_users"
ADD COLUMN "kind" "identity"."user_kind" NOT NULL DEFAULT 'staff',
ADD COLUMN "external_role" "identity"."external_role",
-- An outside party says who it is; a member of staff has no such role.
ADD CONSTRAINT "ck_app_users_external_role" CHECK (("kind" = 'external') = ("external_role" IS NOT NULL));
