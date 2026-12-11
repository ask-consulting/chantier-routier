-- docs/36 (HSE-1): the safety reports of a worksite and their victims.
-- A report is never deleted: corrected or cancelled (HSE-2), kept as a record.
-- No name in it: the accounts by id, set to null when erased, read from the directory.
CREATE TABLE "public"."hse_events" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "worksite_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "severity" TEXT,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "task_id" UUID,
    "place" TEXT,
    -- Null only once anonymised at the end of its keeping.
    "description" TEXT,
    "immediate_actions" TEXT,
    "reported_by_id" UUID,
    "reported_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelled_at" TIMESTAMP(3),
    "cancelled_by_id" UUID,
    "cancel_reason" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pk_hse_events" PRIMARY KEY ("id"),
    -- As HseEventKind and HseSeverity in shared.
    CONSTRAINT "ck_hse_events_kind" CHECK ("kind" IN ('accident', 'near_miss')),
    CONSTRAINT "ck_hse_events_severity" CHECK ("severity" IS NULL OR "severity" IN ('first_aid', 'medical', 'lost_time', 'serious')),
    -- An accident says how serious, a near miss hurt nobody.
    CONSTRAINT "ck_hse_events_severity_kind" CHECK (("severity" IS NOT NULL) = ("kind" = 'accident')),
    -- As HSE_LIMITS in shared, in characters.
    CONSTRAINT "ck_hse_events_place" CHECK ("place" IS NULL OR char_length("place") BETWEEN 1 AND 120),
    CONSTRAINT "ck_hse_events_description" CHECK ("description" IS NULL OR char_length("description") BETWEEN 1 AND 2000),
    CONSTRAINT "ck_hse_events_immediate_actions" CHECK ("immediate_actions" IS NULL OR char_length("immediate_actions") BETWEEN 1 AND 1000),
    CONSTRAINT "ck_hse_events_cancel_reason" CHECK ("cancel_reason" IS NULL OR char_length("cancel_reason") BETWEEN 1 AND 500),
    -- Cancelled with when, or not at all: who may be erased since, the why anonymised.
    CONSTRAINT "ck_hse_events_cancelled" CHECK ("cancelled_at" IS NOT NULL OR ("cancelled_by_id" IS NULL AND "cancel_reason" IS NULL))
);

CREATE UNIQUE INDEX "uq_hse_events_organization_id_request_id" ON "public"."hse_events"("organization_id", "request_id");
CREATE UNIQUE INDEX "uq_hse_events_id_organization_id_worksite_id" ON "public"."hse_events"("id", "organization_id", "worksite_id");
CREATE INDEX "ix_hse_events_worksite_id_occurred_at" ON "public"."hse_events"("worksite_id", "occurred_at" DESC);
CREATE INDEX "ix_hse_events_task_id" ON "public"."hse_events"("task_id");
CREATE INDEX "ix_hse_events_reported_by_id" ON "public"."hse_events"("reported_by_id");
CREATE INDEX "ix_hse_events_cancelled_by_id" ON "public"."hse_events"("cancelled_by_id");

ALTER TABLE "public"."hse_events" ADD CONSTRAINT "fk_hse_events_worksites"
    FOREIGN KEY ("worksite_id", "organization_id") REFERENCES "public"."worksites"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- A plan line with a report on it is not deleted (taskHasRecords): no SET NULL on a composite key.
ALTER TABLE "public"."hse_events" ADD CONSTRAINT "fk_hse_events_worksite_tasks"
    FOREIGN KEY ("task_id", "organization_id", "worksite_id") REFERENCES "public"."worksite_tasks"("id", "organization_id", "worksite_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."hse_events" ADD CONSTRAINT "fk_hse_events_reported_by"
    FOREIGN KEY ("reported_by_id") REFERENCES "identity"."app_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "public"."hse_events" ADD CONSTRAINT "fk_hse_events_cancelled_by"
    FOREIGN KEY ("cancelled_by_id") REFERENCES "identity"."app_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- The workers hurt: of the same company, the report's worksite by construction.
-- Never a key to the assignment, which a team change deletes: checked at the writing.
CREATE TABLE "public"."hse_event_victims" (
    "event_id" UUID NOT NULL,
    "worker_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "worksite_id" UUID NOT NULL,

    CONSTRAINT "pk_hse_event_victims" PRIMARY KEY ("event_id", "worker_id")
);

CREATE INDEX "ix_hse_event_victims_worker_id" ON "public"."hse_event_victims"("worker_id");

-- A worker named in a report is never deleted for good while it is kept.
ALTER TABLE "public"."hse_event_victims" ADD CONSTRAINT "fk_hse_event_victims_workers"
    FOREIGN KEY ("worker_id", "organization_id") REFERENCES "public"."workers"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."hse_event_victims" ADD CONSTRAINT "fk_hse_event_victims_hse_events"
    FOREIGN KEY ("event_id", "organization_id", "worksite_id") REFERENCES "public"."hse_events"("id", "organization_id", "worksite_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The end of keeping opens this one report, set local to its transaction by the
-- keeping job alone. A value empty or malformed never equals an id: false.
CREATE FUNCTION "public"."anonymising_hse_event"("event" UUID) RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('chantia.anonymise_hse_event', true), '') = "event"::text
$$;

-- Never deleted. Changed while open — corrected, cancelled — then frozen. Three
-- exceptions, exactly: the demonstration's purge, an account erased setting its
-- id to null and nothing else, and the end of keeping emptying what it says.
CREATE FUNCTION "public"."hse_event_frozen"() RETURNS trigger LANGUAGE plpgsql AS $$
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
  RETURN NEW;
END;
$$;

CREATE TRIGGER "tg_hse_events_frozen"
    BEFORE UPDATE OR DELETE ON "public"."hse_events"
    FOR EACH ROW EXECUTE FUNCTION "public"."hse_event_frozen"();

-- The victims of a cancelled report are frozen with it, never changed in place.
-- The purge, and the end of keeping of that report, delete them.
CREATE FUNCTION "public"."hse_event_victim_frozen"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  "row" "public"."hse_event_victims" := CASE WHEN TG_OP = 'INSERT' THEN NEW ELSE OLD END;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a hse_event_victim is never changed' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF TG_OP = 'DELETE' AND ("public"."purging_organization"(OLD."organization_id") OR "public"."anonymising_hse_event"(OLD."event_id")) THEN
    RETURN OLD;
  END IF;
  IF EXISTS (SELECT 1 FROM "public"."hse_events" WHERE "id" = "row"."event_id" AND "cancelled_at" IS NOT NULL) THEN
    RAISE EXCEPTION 'the victims of a cancelled hse_event are never changed' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

CREATE TRIGGER "tg_hse_event_victims_frozen"
    BEFORE INSERT OR UPDATE OR DELETE ON "public"."hse_event_victims"
    FOR EACH ROW EXECUTE FUNCTION "public"."hse_event_victim_frozen"();

-- The feed tells of a report and of a safety talk (docs/36 §7.1): their kind or
-- topic code only, never a name — the subject by its id, never labelled.
ALTER TABLE "public"."activity_events" DROP CONSTRAINT "ck_activity_events_kind";
ALTER TABLE "public"."activity_events" ADD CONSTRAINT "ck_activity_events_kind" CHECK ("kind" IN ('timesheet.validated', 'timesheet.corrected', 'task.done', 'task.reopened', 'quantity.recorded', 'control.checked', 'expense.recorded', 'expense.cancelled', 'consumption.recorded', 'equipment.assigned', 'equipment.released', 'equipment.logged', 'plan.edited', 'delivery.received', 'journal.noted', 'measurement.submitted', 'measurement.signed', 'measurement.refused', 'hse.reported', 'safety_talk.held'));
ALTER TABLE "public"."activity_events" ADD CONSTRAINT "ck_activity_events_hse_unnamed" CHECK ("kind" NOT IN ('hse.reported', 'safety_talk.held') OR "subject_label" IS NULL);
