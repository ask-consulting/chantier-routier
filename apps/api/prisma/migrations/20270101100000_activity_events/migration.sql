-- The worksite's activity feed (docs/26): what was done on a site, written by
-- the same transaction as what it tells, read newest first.

CREATE TABLE "public"."activity_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "worksite_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    -- Who did it: the account only, its name read when the feed is read. An account erased leaves the event, without anyone.
    -- actor_id, task_id and subject_id are resolved when the feed is read, by reads scoped to the company
    -- (the directory, TENANT_PRISMA), never by a raw join: the ids alone say nothing of whose they are.
    "actor_id" UUID,
    -- The plan line and the thing it is about, named as then: a later renaming rewrites nothing.
    -- Never a worker's name: frozen here, it could never be erased. It is read by subject_id instead.
    "task_id" UUID,
    "task_label" TEXT,
    "subject_id" UUID,
    "subject_label" TEXT,
    -- What the client words it with: never an amount, never a free text (ACTIVITY_PARAMS, shared).
    "params" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pk_activity_events" PRIMARY KEY ("id"),
    -- The kinds of ACTIVITY_KINDS (shared): one added there is added here.
    CONSTRAINT "ck_activity_events_kind" CHECK ("kind" IN ('timesheet.validated', 'timesheet.corrected', 'task.done', 'task.reopened', 'quantity.recorded', 'control.checked', 'expense.recorded', 'expense.cancelled', 'consumption.recorded', 'equipment.assigned', 'equipment.released', 'equipment.logged', 'plan.edited', 'delivery.received', 'journal.noted', 'measurement.submitted', 'measurement.signed', 'measurement.refused')),
    CONSTRAINT "ck_activity_events_params" CHECK (jsonb_typeof("params") = 'object'),
    -- A plan line named with its id, or not at all.
    CONSTRAINT "ck_activity_events_task" CHECK (("task_id" IS NULL) = ("task_label" IS NULL)),
    -- The kinds whose subject is a worker (ACTIVITY_SUBJECT, shared) keep no name.
    CONSTRAINT "ck_activity_events_worker_unnamed" CHECK ("subject_label" IS NULL OR "kind" NOT IN ('timesheet.corrected'))
);

-- The feed's one read: a worksite's events, newest first, the id breaking a tie.
CREATE INDEX "ix_activity_events_worksite_id_occurred_at_id" ON "public"."activity_events"("worksite_id", "occurred_at" DESC, "id" DESC);
CREATE INDEX "ix_activity_events_actor_id" ON "public"."activity_events"("actor_id");

ALTER TABLE "public"."activity_events" ADD CONSTRAINT "fk_activity_events_worksites"
    FOREIGN KEY ("worksite_id", "organization_id") REFERENCES "public"."worksites"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."activity_events" ADD CONSTRAINT "fk_activity_events_app_users"
    FOREIGN KEY ("actor_id") REFERENCES "identity"."app_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Never changed: an event told is not retold. Two exceptions, exactly: an
-- account erased sets its actor to null (the key above), and the
-- demonstration's purge deletes them.
CREATE FUNCTION "public"."activity_event_frozen"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF "public"."purging_organization"(OLD."organization_id") THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'activity_events are never deleted' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD."actor_id" IS NOT NULL AND NEW."actor_id" IS NULL
     AND (NEW."id", NEW."organization_id", NEW."worksite_id", NEW."kind", NEW."occurred_at", NEW."task_id", NEW."task_label", NEW."subject_id", NEW."subject_label", NEW."params", NEW."created_at")
         IS NOT DISTINCT FROM
         (OLD."id", OLD."organization_id", OLD."worksite_id", OLD."kind", OLD."occurred_at", OLD."task_id", OLD."task_label", OLD."subject_id", OLD."subject_label", OLD."params", OLD."created_at") THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'an activity_event is never changed' USING ERRCODE = 'integrity_constraint_violation';
END;
$$;

CREATE TRIGGER "tg_activity_events_frozen"
    BEFORE UPDATE OR DELETE ON "public"."activity_events"
    FOR EACH ROW EXECUTE FUNCTION "public"."activity_event_frozen"();

-- The day the feed began: what came before is not in it (« suivie depuis le … »).
CREATE TABLE "public"."activity_tracking" (
    "id" BOOLEAN NOT NULL DEFAULT TRUE,
    "started_on" DATE NOT NULL DEFAULT ((now() AT TIME ZONE 'Africa/Tunis')::date),

    CONSTRAINT "pk_activity_tracking" PRIMARY KEY ("id"),
    -- One row, ever.
    CONSTRAINT "ck_activity_tracking_one" CHECK ("id")
);
INSERT INTO "public"."activity_tracking" ("id") VALUES (TRUE);
