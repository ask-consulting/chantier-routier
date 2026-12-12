-- docs/36 (HSE-2): a report corrected keeps what it said before, a version per
-- correction. No change of what a report says without that trace, written in
-- the same transaction: the triggers refuse it.
ALTER TABLE "public"."hse_events" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "public"."hse_events" ADD CONSTRAINT "ck_hse_events_version" CHECK ("version" >= 1);

CREATE TABLE "public"."hse_event_versions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "worksite_id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    -- The report's version this row keeps: what it said before becoming version + 1.
    "version" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "severity" TEXT,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "task_id" UUID,
    "place" TEXT,
    "description" TEXT,
    "immediate_actions" TEXT,
    -- The victims by worker id, sorted, never by name.
    "victim_ids" UUID[] NOT NULL,
    "by_id" UUID,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reason" TEXT NOT NULL,

    CONSTRAINT "pk_hse_event_versions" PRIMARY KEY ("id"),
    CONSTRAINT "ck_hse_event_versions_version" CHECK ("version" >= 1),
    CONSTRAINT "ck_hse_event_versions_reason" CHECK (char_length("reason") BETWEEN 1 AND 500)
);

CREATE UNIQUE INDEX "uq_hse_event_versions_event_id_version" ON "public"."hse_event_versions"("event_id", "version");
CREATE INDEX "ix_hse_event_versions_by_id" ON "public"."hse_event_versions"("by_id");

ALTER TABLE "public"."hse_event_versions" ADD CONSTRAINT "fk_hse_event_versions_hse_events"
    FOREIGN KEY ("event_id", "organization_id", "worksite_id") REFERENCES "public"."hse_events"("id", "organization_id", "worksite_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "public"."hse_event_versions" ADD CONSTRAINT "fk_hse_event_versions_by"
    FOREIGN KEY ("by_id") REFERENCES "identity"."app_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Whether a row's xmin (an xid, 32 bits) is the transaction whose full id
-- (txid_current: 64 bits, the epoch in the high half) is given: compared on
-- the low 32 bits alone. Pure, to be tested with ids past 2^32.
CREATE FUNCTION "public"."xid_is_transaction"("row_xmin" XID, "full_id" BIGINT) RETURNS BOOLEAN LANGUAGE sql IMMUTABLE AS $$
  SELECT "row_xmin"::text::bigint = "full_id" % 4294967296
$$;

-- Whether a row was written by the transaction running. Prisma opens no
-- savepoint in an interactive transaction: the row's xmin is the top one.
CREATE FUNCTION "public"."written_in_this_transaction"("row_xmin" XID) RETURNS BOOLEAN LANGUAGE sql VOLATILE AS $$
  SELECT "public"."xid_is_transaction"("row_xmin", txid_current())
$$;

-- The reports inserted by the transaction running, kept local to it: a
-- report's first victims are written with it, and only then. An UPDATE makes
-- a row's xmin current too, so xmin alone cannot tell a report made here.
CREATE FUNCTION "public"."hse_event_inserted"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('chantia.hse_inserted', coalesce(current_setting('chantia.hse_inserted', true), '') || ',' || NEW."id"::text, true);
  RETURN NEW;
END;
$$;

CREATE TRIGGER "tg_hse_events_inserted"
    AFTER INSERT ON "public"."hse_events"
    FOR EACH ROW EXECUTE FUNCTION "public"."hse_event_inserted"();

-- Whether the report was inserted by the transaction running.
CREATE FUNCTION "public"."hse_event_inserted_here"("event" UUID) RETURNS BOOLEAN LANGUAGE sql VOLATILE AS $$
  SELECT strpos(coalesce(current_setting('chantia.hse_inserted', true), '') || ',', ',' || "event"::text || ',') > 0
$$;

-- The victims of a report, as a version keeps them.
CREATE FUNCTION "public"."hse_event_victim_ids"("event" UUID) RETURNS UUID[] LANGUAGE sql STABLE AS $$
  SELECT coalesce(array_agg("worker_id" ORDER BY "worker_id"), '{}') FROM "public"."hse_event_victims" WHERE "event_id" = "event"
$$;

-- What a report says changes only with the version that keeps it before, of
-- the same transaction, its number the next. Cancelling is no change of it:
-- its columns are its own trace.
CREATE OR REPLACE FUNCTION "public"."hse_event_frozen"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF "public"."purging_organization"(OLD."organization_id") THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'hse_events are never deleted' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF (OLD."reported_by_id" IS NOT NULL AND NEW."reported_by_id" IS NULL
        AND to_jsonb(NEW) - 'reported_by_id' = to_jsonb(OLD) - 'reported_by_id')
     OR (OLD."cancelled_by_id" IS NOT NULL AND NEW."cancelled_by_id" IS NULL
        AND to_jsonb(NEW) - 'cancelled_by_id' = to_jsonb(OLD) - 'cancelled_by_id') THEN
    RETURN NEW;
  END IF;
  IF "public"."anonymising_hse_event"(OLD."id")
     AND to_jsonb(NEW) - ARRAY['description', 'place', 'immediate_actions', 'cancel_reason'] = to_jsonb(OLD) - ARRAY['description', 'place', 'immediate_actions', 'cancel_reason']
     AND NEW."description" IS NULL AND NEW."place" IS NULL AND NEW."immediate_actions" IS NULL AND NEW."cancel_reason" IS NULL THEN
    RETURN NEW;
  END IF;
  IF OLD."cancelled_at" IS NOT NULL THEN
    RAISE EXCEPTION 'a cancelled hse_event is never changed' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  -- Who reported what, where and when is never corrected: a correction never
  -- moves a report nor changes its author (whose id only ever goes to NULL, above).
  IF NEW."id" IS DISTINCT FROM OLD."id"
     OR NEW."organization_id" IS DISTINCT FROM OLD."organization_id"
     OR NEW."worksite_id" IS DISTINCT FROM OLD."worksite_id"
     OR NEW."request_id" IS DISTINCT FROM OLD."request_id"
     OR NEW."reported_at" IS DISTINCT FROM OLD."reported_at"
     OR (NEW."reported_by_id" IS DISTINCT FROM OLD."reported_by_id" AND NEW."reported_by_id" IS NOT NULL) THEN
    RAISE EXCEPTION 'the identity of a hse_event never changes' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  -- updated_at alone is no change of a report: refused, as it would make
  -- the row's xmin current with nothing kept.
  IF to_jsonb(NEW) - 'updated_at' = to_jsonb(OLD) - 'updated_at' AND NEW."updated_at" IS DISTINCT FROM OLD."updated_at" THEN
    RAISE EXCEPTION 'a hse_event never changes its updated_at alone' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW."version" IS DISTINCT FROM OLD."version"
     OR (to_jsonb(NEW) - ARRAY['cancelled_at', 'cancelled_by_id', 'cancel_reason', 'updated_at'])
        IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['cancelled_at', 'cancelled_by_id', 'cancel_reason', 'updated_at']) THEN
    IF NEW."version" <> OLD."version" + 1 OR NOT EXISTS (
      SELECT 1 FROM "public"."hse_event_versions" v
      WHERE v."event_id" = OLD."id" AND v."version" = OLD."version"
        AND "public"."written_in_this_transaction"(v."xmin")
        AND v."kind" = OLD."kind" AND v."severity" IS NOT DISTINCT FROM OLD."severity"
        AND v."occurred_at" = OLD."occurred_at" AND v."task_id" IS NOT DISTINCT FROM OLD."task_id"
        AND v."place" IS NOT DISTINCT FROM OLD."place" AND v."description" IS NOT DISTINCT FROM OLD."description"
        AND v."immediate_actions" IS NOT DISTINCT FROM OLD."immediate_actions"
        AND v."victim_ids" = "public"."hse_event_victim_ids"(OLD."id")
    ) THEN
      RAISE EXCEPTION 'a hse_event changes only with its version kept before' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- The victims change with their report only: in the transaction that inserted
-- it, or corrected with the version before it kept. Frozen once cancelled.
CREATE OR REPLACE FUNCTION "public"."hse_event_victim_frozen"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  "row" "public"."hse_event_victims" := CASE WHEN TG_OP = 'INSERT' THEN NEW ELSE OLD END;
  "event" RECORD;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a hse_event_victim is never changed' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF TG_OP = 'DELETE' AND ("public"."purging_organization"(OLD."organization_id") OR "public"."anonymising_hse_event"(OLD."event_id")) THEN
    RETURN OLD;
  END IF;
  SELECT e."cancelled_at", e."version", e."xmin" AS "row_xmin" INTO "event" FROM "public"."hse_events" e WHERE e."id" = "row"."event_id";
  IF "event"."cancelled_at" IS NOT NULL THEN
    RAISE EXCEPTION 'the victims of a cancelled hse_event are never changed' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NOT "public"."written_in_this_transaction"("event"."row_xmin")
     OR ("event"."version" = 1 AND NOT "public"."hse_event_inserted_here"("row"."event_id"))
     OR ("event"."version" > 1 AND NOT EXISTS (
       SELECT 1 FROM "public"."hse_event_versions" v
       WHERE v."event_id" = "row"."event_id" AND v."version" = "event"."version" - 1 AND "public"."written_in_this_transaction"(v."xmin"))) THEN
    RAISE EXCEPTION 'the victims of a hse_event change only with its correction' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

-- A version is kept as written: its author may be erased, nothing else. Gone
-- with the demonstration's purge, or with its report's end of keeping.
CREATE FUNCTION "public"."hse_event_version_frozen"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF "public"."purging_organization"(OLD."organization_id") THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF "public"."anonymising_hse_event"(OLD."event_id") THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'a hse_event_version is never deleted' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD."by_id" IS NOT NULL AND NEW."by_id" IS NULL AND to_jsonb(NEW) - 'by_id' = to_jsonb(OLD) - 'by_id' THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'a hse_event_version is never changed' USING ERRCODE = 'integrity_constraint_violation';
END;
$$;

CREATE TRIGGER "tg_hse_event_versions_frozen"
    BEFORE UPDATE OR DELETE ON "public"."hse_event_versions"
    FOR EACH ROW EXECUTE FUNCTION "public"."hse_event_version_frozen"();
