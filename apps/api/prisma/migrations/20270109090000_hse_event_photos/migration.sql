-- docs/36 (HSE-3): the photos of a safety report, files of kind hse_photo sent
-- first. Each attached once, to one report, of its company and worksite. Added
-- with the report or by a correction, never taken away but by the end of
-- keeping or the demonstration's purge. Frozen once the report is cancelled.
CREATE TABLE "public"."hse_event_photos" (
    "file_id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "worksite_id" UUID NOT NULL,
    -- Its place among the report's photos, from 0.
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pk_hse_event_photos" PRIMARY KEY ("file_id"),
    CONSTRAINT "ck_hse_event_photos_position" CHECK ("position" BETWEEN 0 AND 5)
);

CREATE UNIQUE INDEX "uq_hse_event_photos_event_id_position" ON "public"."hse_event_photos"("event_id", "position");
-- The key a one-to-one on the composite needs.
CREATE UNIQUE INDEX "uq_hse_event_photos_file_id_organization_id_worksite_id" ON "public"."hse_event_photos"("file_id", "organization_id", "worksite_id");
CREATE INDEX "ix_hse_event_photos_organization_id" ON "public"."hse_event_photos"("organization_id");

ALTER TABLE "public"."hse_event_photos" ADD CONSTRAINT "fk_hse_event_photos_hse_events"
    FOREIGN KEY ("event_id", "organization_id", "worksite_id") REFERENCES "public"."hse_events"("id", "organization_id", "worksite_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "public"."hse_event_photos" ADD CONSTRAINT "fk_hse_event_photos_files"
    FOREIGN KEY ("file_id", "organization_id", "worksite_id") REFERENCES "public"."files"("id", "organization_id", "worksite_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- What a version keeps of the photos, by file id in their order.
ALTER TABLE "public"."hse_event_versions" ADD COLUMN "photo_ids" UUID[] NOT NULL DEFAULT '{}';

CREATE FUNCTION "public"."hse_event_photo_ids"("event" UUID) RETURNS UUID[] LANGUAGE sql STABLE AS $$
  SELECT coalesce(array_agg("file_id" ORDER BY "position"), '{}') FROM "public"."hse_event_photos" WHERE "event_id" = "event"
$$;

-- The report's trigger as hse_event_versions left it, its version compared on
-- the photos too: nothing else of it changes here.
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
        AND v."photo_ids" = "public"."hse_event_photo_ids"(OLD."id")
    ) THEN
      RAISE EXCEPTION 'a hse_event changes only with its version kept before' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- A photo is added with its report's writing — created, or corrected with its
-- version kept in this transaction — and is a file of kind hse_photo. It is
-- never changed, and taken away only by the purge or its report's end of
-- keeping. Frozen once the report is cancelled.
CREATE FUNCTION "public"."hse_event_photo_frozen"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  "event" RECORD;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a hse_event_photo is never changed' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF "public"."purging_organization"(OLD."organization_id") OR "public"."anonymising_hse_event"(OLD."event_id") THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'a hse_event_photo is never taken away' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "public"."files" f WHERE f."id" = NEW."file_id" AND f."kind" = 'hse_photo') THEN
    RAISE EXCEPTION 'a hse_event_photo is a file of kind hse_photo' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  SELECT e."cancelled_at", e."version", e."xmin" AS "row_xmin" INTO "event" FROM "public"."hse_events" e WHERE e."id" = NEW."event_id";
  IF "event"."cancelled_at" IS NOT NULL THEN
    RAISE EXCEPTION 'the photos of a cancelled hse_event are never changed' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NOT "public"."written_in_this_transaction"("event"."row_xmin")
     OR ("event"."version" = 1 AND NOT "public"."hse_event_inserted_here"(NEW."event_id"))
     OR ("event"."version" > 1 AND NOT EXISTS (
       SELECT 1 FROM "public"."hse_event_versions" v
       WHERE v."event_id" = NEW."event_id" AND v."version" = "event"."version" - 1 AND "public"."written_in_this_transaction"(v."xmin"))) THEN
    RAISE EXCEPTION 'the photos of a hse_event change only with its writing' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "tg_hse_event_photos_frozen"
    BEFORE INSERT OR UPDATE OR DELETE ON "public"."hse_event_photos"
    FOR EACH ROW EXECUTE FUNCTION "public"."hse_event_photo_frozen"();
