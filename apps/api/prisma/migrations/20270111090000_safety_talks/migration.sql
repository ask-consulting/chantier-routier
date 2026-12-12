-- docs/36 (HSE-4): the safety talks of a worksite and who attended. Frozen as
-- made: never corrected nor cancelled, kept as a record. No name in it: the
-- account by id, set to null when erased, the workers by id.
CREATE TABLE "public"."safety_talks" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "worksite_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "held_on" DATE NOT NULL,
    "topic_code" TEXT,
    -- A free topic. Emptied by the end of its keeping, as notes and the signed sheet.
    "topic_text" TEXT,
    "notes" TEXT,
    -- A photo of the signed sheet, a file of kind hse_photo.
    "photo_file_id" UUID,
    "led_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pk_safety_talks" PRIMARY KEY ("id"),
    -- As SAFETY_TALK_TOPICS in shared.
    CONSTRAINT "ck_safety_talks_topic_code" CHECK ("topic_code" IS NULL OR "topic_code" IN ('traffic', 'machines', 'trenches', 'heat', 'ppe', 'lifting', 'products', 'housekeeping')),
    -- One at most: exactly one when made (trigger), none left of a free topic anonymised.
    CONSTRAINT "ck_safety_talks_topic" CHECK ("topic_code" IS NULL OR "topic_text" IS NULL),
    -- As HSE_LIMITS in shared, in characters.
    CONSTRAINT "ck_safety_talks_topic_text" CHECK ("topic_text" IS NULL OR char_length("topic_text") BETWEEN 1 AND 120),
    CONSTRAINT "ck_safety_talks_notes" CHECK ("notes" IS NULL OR char_length("notes") BETWEEN 1 AND 1000)
);

CREATE UNIQUE INDEX "uq_safety_talks_organization_id_request_id" ON "public"."safety_talks"("organization_id", "request_id");
CREATE UNIQUE INDEX "uq_safety_talks_id_organization_id_worksite_id" ON "public"."safety_talks"("id", "organization_id", "worksite_id");
-- A signed sheet is one talk's. The composite is the key a one-to-one needs.
CREATE UNIQUE INDEX "uq_safety_talks_photo_file_id" ON "public"."safety_talks"("photo_file_id");
CREATE UNIQUE INDEX "uq_safety_talks_photo_file_id_organization_id_worksite_id" ON "public"."safety_talks"("photo_file_id", "organization_id", "worksite_id");
-- The order of a page: the day, then the making, then the id.
CREATE INDEX "ix_safety_talks_worksite_id_held_on_created_at_id" ON "public"."safety_talks"("worksite_id", "held_on" DESC, "created_at" DESC, "id" DESC);
CREATE INDEX "ix_safety_talks_led_by_id" ON "public"."safety_talks"("led_by_id");

ALTER TABLE "public"."safety_talks" ADD CONSTRAINT "fk_safety_talks_worksites"
    FOREIGN KEY ("worksite_id", "organization_id") REFERENCES "public"."worksites"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."safety_talks" ADD CONSTRAINT "fk_safety_talks_files"
    FOREIGN KEY ("photo_file_id", "organization_id", "worksite_id") REFERENCES "public"."files"("id", "organization_id", "worksite_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."safety_talks" ADD CONSTRAINT "fk_safety_talks_led_by"
    FOREIGN KEY ("led_by_id") REFERENCES "identity"."app_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Who attended: of the same company, the talk's worksite by construction.
-- Never a key to the assignment, which a team change deletes: checked at the writing.
CREATE TABLE "public"."safety_talk_participants" (
    "talk_id" UUID NOT NULL,
    "worker_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "worksite_id" UUID NOT NULL,

    CONSTRAINT "pk_safety_talk_participants" PRIMARY KEY ("talk_id", "worker_id")
);

CREATE INDEX "ix_safety_talk_participants_worker_id" ON "public"."safety_talk_participants"("worker_id");

ALTER TABLE "public"."safety_talk_participants" ADD CONSTRAINT "fk_safety_talk_participants_workers"
    FOREIGN KEY ("worker_id", "organization_id") REFERENCES "public"."workers"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."safety_talk_participants" ADD CONSTRAINT "fk_safety_talk_participants_safety_talks"
    FOREIGN KEY ("talk_id", "organization_id", "worksite_id") REFERENCES "public"."safety_talks"("id", "organization_id", "worksite_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The end of keeping opens this one talk, set local to its transaction by the
-- keeping job alone. A value empty or malformed never equals an id: false.
CREATE FUNCTION "public"."anonymising_safety_talk"("talk" UUID) RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('chantia.anonymise_safety_talk', true), '') = "talk"::text
$$;

-- The talks inserted by the transaction running, kept local to it: who
-- attended is written with the talk, and only then.
CREATE FUNCTION "public"."safety_talk_inserted"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('chantia.safety_talks_inserted', coalesce(current_setting('chantia.safety_talks_inserted', true), '') || ',' || NEW."id"::text, true);
  RETURN NEW;
END;
$$;

CREATE TRIGGER "tg_safety_talks_inserted"
    AFTER INSERT ON "public"."safety_talks"
    FOR EACH ROW EXECUTE FUNCTION "public"."safety_talk_inserted"();

CREATE FUNCTION "public"."safety_talk_inserted_here"("talk" UUID) RETURNS BOOLEAN LANGUAGE sql VOLATILE AS $$
  SELECT strpos(coalesce(current_setting('chantia.safety_talks_inserted', true), '') || ',', ',' || "talk"::text || ',') > 0
$$;

-- Whether a photo is a talk's signed sheet, the file held first: a report and
-- a talk taking the same one at once wait for each other, and the second sees
-- the first. A statement of its own after the lock reads what was committed.
CREATE FUNCTION "public"."hse_photo_on_a_talk"("file" UUID) RETURNS BOOLEAN LANGUAGE plpgsql VOLATILE AS $$
BEGIN
  PERFORM 1 FROM "public"."files" f WHERE f."id" = "file" FOR UPDATE;
  RETURN EXISTS (SELECT 1 FROM "public"."safety_talks" t WHERE t."photo_file_id" = "file");
END;
$$;

-- A talk is made with one topic exactly, its sheet a photo of kind hse_photo
-- on no report. Then never changed nor deleted. Three exceptions, exactly: the
-- demonstration's purge, an account erased setting its id to null and nothing
-- else, and the end of keeping emptying what it says.
CREATE FUNCTION "public"."safety_talk_frozen"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF num_nonnulls(NEW."topic_code", NEW."topic_text") <> 1 THEN
      RAISE EXCEPTION 'a safety_talk has exactly one topic' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    IF NEW."photo_file_id" IS NOT NULL THEN
      PERFORM 1 FROM "public"."files" f WHERE f."id" = NEW."photo_file_id" FOR UPDATE;
      IF NOT EXISTS (SELECT 1 FROM "public"."files" f WHERE f."id" = NEW."photo_file_id" AND f."kind" = 'hse_photo') THEN
        RAISE EXCEPTION 'the sheet of a safety_talk is a file of kind hse_photo' USING ERRCODE = 'integrity_constraint_violation';
      END IF;
      IF EXISTS (SELECT 1 FROM "public"."hse_event_photos" p WHERE p."file_id" = NEW."photo_file_id") THEN
        RAISE EXCEPTION 'the sheet of a safety_talk is not on a hse_event already' USING ERRCODE = 'integrity_constraint_violation';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF "public"."purging_organization"(OLD."organization_id") THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'safety_talks are never deleted' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD."led_by_id" IS NOT NULL AND NEW."led_by_id" IS NULL AND to_jsonb(NEW) - 'led_by_id' = to_jsonb(OLD) - 'led_by_id' THEN
    RETURN NEW;
  END IF;
  IF "public"."anonymising_safety_talk"(OLD."id")
     AND to_jsonb(NEW) - ARRAY['topic_text', 'notes', 'photo_file_id'] = to_jsonb(OLD) - ARRAY['topic_text', 'notes', 'photo_file_id']
     AND NEW."topic_text" IS NULL AND NEW."notes" IS NULL AND NEW."photo_file_id" IS NULL THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'a safety_talk is never changed' USING ERRCODE = 'integrity_constraint_violation';
END;
$$;

CREATE TRIGGER "tg_safety_talks_frozen"
    BEFORE INSERT OR UPDATE OR DELETE ON "public"."safety_talks"
    FOR EACH ROW EXECUTE FUNCTION "public"."safety_talk_frozen"();

-- Who attended is written with the talk, never changed. The purge, and the end
-- of keeping of that talk, delete them.
CREATE FUNCTION "public"."safety_talk_participant_frozen"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a safety_talk_participant is never changed' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF "public"."purging_organization"(OLD."organization_id") OR "public"."anonymising_safety_talk"(OLD."talk_id") THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'a safety_talk_participant is never taken away' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NOT "public"."safety_talk_inserted_here"(NEW."talk_id") THEN
    RAISE EXCEPTION 'the participants of a safety_talk are written with it' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "tg_safety_talk_participants_frozen"
    BEFORE INSERT OR UPDATE OR DELETE ON "public"."safety_talk_participants"
    FOR EACH ROW EXECUTE FUNCTION "public"."safety_talk_participant_frozen"();

-- A report's photo, as hse_event_photos left it, refused when it is a talk's
-- signed sheet: nothing else of it changes here.
CREATE OR REPLACE FUNCTION "public"."hse_event_photo_frozen"() RETURNS trigger LANGUAGE plpgsql AS $$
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
  IF "public"."hse_photo_on_a_talk"(NEW."file_id") THEN
    RAISE EXCEPTION 'a hse_event_photo is not on a safety talk already' USING ERRCODE = 'integrity_constraint_violation';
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
