-- Profiles and accesses replace the four fixed roles and the worksite members.
--
-- A profile is a named set of permissions; an access gives one to one person,
-- on every worksite or on a list of them. The list is also the worksite's
-- team, so `worksite_members` folds into it and goes.
--
-- Nothing changes for the accounts there are: each receives the base profile
-- of its role — the same permissions — on the same worksites as before. The
-- administrator and the project lead (former « conducteur ») keep every
-- worksite; anybody else keeps the worksites they were a member of.

CREATE TABLE "public"."access_profiles" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "permissions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "is_admin" BOOLEAN NOT NULL DEFAULT false,
    "base_key" "identity"."user_role",
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pk_access_profiles" PRIMARY KEY ("id")
);

CREATE TABLE "public"."user_accesses" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "profile_id" UUID NOT NULL,
    "all_worksites" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pk_user_accesses" PRIMARY KEY ("id")
);

CREATE TABLE "public"."user_access_worksites" (
    "organization_id" UUID NOT NULL,
    "access_id" UUID NOT NULL,
    "worksite_id" UUID NOT NULL,

    CONSTRAINT "pk_user_access_worksites" PRIMARY KEY ("access_id","worksite_id")
);

CREATE INDEX "ix_access_profiles_organization_id" ON "public"."access_profiles"("organization_id");
CREATE UNIQUE INDEX "uq_access_profiles_organization_id_name" ON "public"."access_profiles"("organization_id", "name");
CREATE UNIQUE INDEX "uq_access_profiles_organization_id_base_key" ON "public"."access_profiles"("organization_id", "base_key");
CREATE INDEX "ix_user_accesses_organization_id" ON "public"."user_accesses"("organization_id");
CREATE INDEX "ix_user_accesses_user_id" ON "public"."user_accesses"("user_id");
CREATE INDEX "ix_user_accesses_profile_id" ON "public"."user_accesses"("profile_id");
CREATE UNIQUE INDEX "uq_user_accesses_user_id_profile_id_all_worksites" ON "public"."user_accesses"("user_id", "profile_id", "all_worksites");
CREATE INDEX "ix_user_access_worksites_organization_id" ON "public"."user_access_worksites"("organization_id");
CREATE INDEX "ix_user_access_worksites_worksite_id" ON "public"."user_access_worksites"("worksite_id");

ALTER TABLE "public"."user_accesses" ADD CONSTRAINT "fk_user_accesses_access_profiles" FOREIGN KEY ("profile_id") REFERENCES "public"."access_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."user_access_worksites" ADD CONSTRAINT "fk_user_access_worksites_user_accesses" FOREIGN KEY ("access_id") REFERENCES "public"."user_accesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "public"."user_access_worksites" ADD CONSTRAINT "fk_user_access_worksites_worksites" FOREIGN KEY ("worksite_id") REFERENCES "public"."worksites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The four base profiles, in every organization. Same permissions as
-- `packages/shared/src/access/role-permissions.ts` on the day of this migration.
INSERT INTO "public"."access_profiles" ("organization_id", "name", "description", "permissions", "is_admin", "base_key")
SELECT o."id", p."name", p."description", p."permissions", p."is_admin", p."base_key"::"identity"."user_role"
FROM "identity"."organizations" o
CROSS JOIN (VALUES
  ('Administrateur', 'Tout, sur tous les chantiers — y compris les comptes et les profils.', ARRAY['organization:read', 'organization:manage', 'user:read', 'user:manage', 'worksite:read', 'worksite:manage', 'client:read', 'client:manage', 'equipment:read', 'equipment:manage', 'equipment:correct-history', 'material:read', 'material:manage', 'plan:read', 'plan:manage', 'progress:record', 'worker:read', 'worker:manage', 'timesheet:read', 'timesheet:record', 'timesheet:manage', 'timesheet:correct', 'expense:read', 'expense:record', 'expense:manage', 'budget:read', 'budget:manage']::TEXT[], TRUE, 'admin'),
  ('Chef de projet', 'Dirige ses chantiers et leur argent ; ne gère pas les comptes.', ARRAY['organization:read', 'user:read', 'worksite:read', 'worksite:manage', 'client:read', 'client:manage', 'equipment:read', 'equipment:manage', 'material:read', 'material:manage', 'plan:read', 'plan:manage', 'progress:record', 'worker:read', 'worker:manage', 'timesheet:read', 'timesheet:record', 'timesheet:manage', 'timesheet:correct', 'expense:read', 'expense:record', 'expense:manage', 'budget:read', 'budget:manage']::TEXT[], FALSE, 'site_manager'),
  ('Chef de chantier', 'Le terrain : pointage, avancement, dépenses.', ARRAY['worksite:read', 'client:read', 'equipment:read', 'material:read', 'plan:read', 'progress:record', 'worker:read', 'timesheet:read', 'timesheet:record', 'timesheet:manage', 'expense:read', 'expense:record']::TEXT[], FALSE, 'foreman'),
  ('Ouvrier', 'Consulter ses chantiers.', ARRAY['worksite:read', 'timesheet:read', 'timesheet:record']::TEXT[], FALSE, 'worker')

) AS p("name", "description", "permissions", "is_admin", "base_key");

-- Every account: its role's profile.
INSERT INTO "public"."user_accesses" ("organization_id", "user_id", "profile_id", "all_worksites")
SELECT u."organization_id", u."id", p."id", u."role" IN ('admin', 'site_manager')
FROM "identity"."app_users" u
JOIN "public"."access_profiles" p ON p."organization_id" = u."organization_id" AND p."base_key" = u."role";

-- On the worksites it was a member of, when it does not hold them all.
INSERT INTO "public"."user_access_worksites" ("organization_id", "access_id", "worksite_id")
SELECT m."organization_id", a."id", m."worksite_id"
FROM "public"."worksite_members" m
JOIN "public"."user_accesses" a ON a."user_id" = m."user_id" AND a."all_worksites" = false;

DROP TABLE "public"."worksite_members";
