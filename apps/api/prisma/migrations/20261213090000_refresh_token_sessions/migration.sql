-- « Mes appareils »: a session is a chain of rotations — a refresh keeps its
-- session id, a sign-in starts a new one, a switch of company keeps it (the
-- same device). Additive: the column is filled for the rows already there,
-- then made required.
ALTER TABLE "identity"."refresh_tokens" ADD COLUMN "session_id" UUID;

-- Each chain's first row (no row was rotated into it) names its session;
-- the rows it was rotated into inherit it, following replaced_by. Bounded in
-- depth: a cycle (which no write makes, but a row edited by hand could) stops
-- there instead of running on.
WITH RECURSIVE "chain" ("id", "root", "depth") AS (
    SELECT t."id", t."id", 0
    FROM "identity"."refresh_tokens" t
    WHERE NOT EXISTS (SELECT 1 FROM "identity"."refresh_tokens" p WHERE p."replaced_by" = t."id")
  UNION ALL
    SELECT next."id", chain."root", chain."depth" + 1
    FROM "chain"
    JOIN "identity"."refresh_tokens" prev ON prev."id" = chain."id"
    JOIN "identity"."refresh_tokens" next ON next."id" = prev."replaced_by"
    WHERE chain."depth" < 10000
)
UPDATE "identity"."refresh_tokens" t
SET "session_id" = chain."root"
FROM "chain"
WHERE chain."id" = t."id" AND t."session_id" IS NULL;

-- What no chain reached — a cycle — is a session of its own.
UPDATE "identity"."refresh_tokens" SET "session_id" = "id" WHERE "session_id" IS NULL;

ALTER TABLE "identity"."refresh_tokens" ALTER COLUMN "session_id" SET NOT NULL;
-- Set only now, after the filling (a default given with the column would have
-- filled every row at once): during the deployment, the instance still running
-- the previous code writes tokens without a session id — each then opens a
-- session of its own instead of failing. To be dropped by a later migration (#195).
ALTER TABLE "identity"."refresh_tokens" ALTER COLUMN "session_id" SET DEFAULT gen_random_uuid();
CREATE INDEX "ix_refresh_tokens_session_id" ON "identity"."refresh_tokens"("session_id");
-- (user_id, revoked_at) serves every lookup by user_id: the index on it alone goes.
CREATE INDEX "ix_refresh_tokens_user_id_revoked_at" ON "identity"."refresh_tokens"("user_id", "revoked_at");
DROP INDEX "identity"."ix_refresh_tokens_user_id";
