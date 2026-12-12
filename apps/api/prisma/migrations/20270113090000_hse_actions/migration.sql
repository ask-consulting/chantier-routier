-- docs/36 section 2.3 (HSE-4): what is decided after a safety report, and the
-- closing of an accident that needs nothing more. Adds only: two new tables,
-- no row, function or check of before is touched.
-- No name in them: the accounts by id, set to null when erased, read from the directory.
CREATE TABLE "public"."hse_actions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "worksite_id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    -- Chosen by the client, a namespace of its own beside the reports'.
    "request_id" UUID NOT NULL,
    -- Null only once its report is anonymised at the end of its keeping.
    "text" TEXT,
    "due_on" DATE,
    "owner_id" UUID,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "done_at" TIMESTAMP(3),
    "done_by_id" UUID,
    "withdrawn_at" TIMESTAMP(3),
    "withdrawn_by_id" UUID,
    "withdraw_reason" TEXT,

    CONSTRAINT "pk_hse_actions" PRIMARY KEY ("id"),
    -- HSE_LIMITS.actionTextMax in shared, which does not count an emoji's selector: twice as many at most here.
    CONSTRAINT "ck_hse_actions_text" CHECK ("text" IS NULL OR char_length("text") BETWEEN 1 AND 1000),
    CONSTRAINT "ck_hse_actions_withdraw_reason" CHECK ("withdraw_reason" IS NULL OR char_length("withdraw_reason") BETWEEN 1 AND 500),
    -- Done or withdrawn with when, never both: who may be erased since, the why anonymised.
    CONSTRAINT "ck_hse_actions_done" CHECK ("done_at" IS NOT NULL OR "done_by_id" IS NULL),
    CONSTRAINT "ck_hse_actions_withdrawn" CHECK ("withdrawn_at" IS NOT NULL OR ("withdrawn_by_id" IS NULL AND "withdraw_reason" IS NULL)),
    CONSTRAINT "ck_hse_actions_one_end" CHECK ("done_at" IS NULL OR "withdrawn_at" IS NULL)
);

CREATE UNIQUE INDEX "uq_hse_actions_organization_id_request_id" ON "public"."hse_actions"("organization_id", "request_id");
CREATE INDEX "ix_hse_actions_event_id_created_at" ON "public"."hse_actions"("event_id", "created_at");
CREATE INDEX "ix_hse_actions_owner_id" ON "public"."hse_actions"("owner_id");
CREATE INDEX "ix_hse_actions_created_by_id" ON "public"."hse_actions"("created_by_id");
CREATE INDEX "ix_hse_actions_done_by_id" ON "public"."hse_actions"("done_by_id");
CREATE INDEX "ix_hse_actions_withdrawn_by_id" ON "public"."hse_actions"("withdrawn_by_id");

ALTER TABLE "public"."hse_actions" ADD CONSTRAINT "fk_hse_actions_hse_events"
    FOREIGN KEY ("event_id", "organization_id", "worksite_id") REFERENCES "public"."hse_events"("id", "organization_id", "worksite_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "public"."hse_actions" ADD CONSTRAINT "fk_hse_actions_owner"
    FOREIGN KEY ("owner_id") REFERENCES "identity"."app_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "public"."hse_actions" ADD CONSTRAINT "fk_hse_actions_created_by"
    FOREIGN KEY ("created_by_id") REFERENCES "identity"."app_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "public"."hse_actions" ADD CONSTRAINT "fk_hse_actions_done_by"
    FOREIGN KEY ("done_by_id") REFERENCES "identity"."app_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "public"."hse_actions" ADD CONSTRAINT "fk_hse_actions_withdrawn_by"
    FOREIGN KEY ("withdrawn_by_id") REFERENCES "identity"."app_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A report's closing, once at most: a row of its own, so that closing changes
-- nothing of the report, its updated_at included.
CREATE TABLE "public"."hse_event_closings" (
    "event_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "worksite_id" UUID NOT NULL,
    "by_id" UUID,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- Null only once its report is anonymised at the end of its keeping.
    "reason" TEXT,

    CONSTRAINT "pk_hse_event_closings" PRIMARY KEY ("event_id"),
    CONSTRAINT "ck_hse_event_closings_reason" CHECK ("reason" IS NULL OR char_length("reason") BETWEEN 1 AND 500)
);

-- The key a one-to-one on the composite needs.
CREATE UNIQUE INDEX "uq_hse_event_closings_event_id_organization_id_worksite_id" ON "public"."hse_event_closings"("event_id", "organization_id", "worksite_id");
CREATE INDEX "ix_hse_event_closings_by_id" ON "public"."hse_event_closings"("by_id");

ALTER TABLE "public"."hse_event_closings" ADD CONSTRAINT "fk_hse_event_closings_hse_events"
    FOREIGN KEY ("event_id", "organization_id", "worksite_id") REFERENCES "public"."hse_events"("id", "organization_id", "worksite_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "public"."hse_event_closings" ADD CONSTRAINT "fk_hse_event_closings_by"
    FOREIGN KEY ("by_id") REFERENCES "identity"."app_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Whether a report is cancelled, its row held first: an action and a
-- cancelling at once wait for each other, and the second sees the first.
CREATE FUNCTION "public"."hse_event_is_cancelled"("event" UUID) RETURNS BOOLEAN LANGUAGE plpgsql VOLATILE AS $$
BEGIN
  PERFORM 1 FROM "public"."hse_events" e WHERE e."id" = "event" FOR UPDATE;
  RETURN EXISTS (SELECT 1 FROM "public"."hse_events" e WHERE e."id" = "event" AND e."cancelled_at" IS NOT NULL);
END;
$$;

-- An action is added as decided, then ends once: done, or withdrawn with why.
-- Never deleted, nor changed otherwise. Three exceptions, exactly: the
-- demonstration's purge, an account erased setting its id to null and nothing
-- else, and its report's end of keeping emptying what it says.
CREATE FUNCTION "public"."hse_action_frozen"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  "ends" TEXT[] := ARRAY['done_at', 'done_by_id', 'withdrawn_at', 'withdrawn_by_id', 'withdraw_reason'];
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."text" IS NULL OR NEW."created_by_id" IS NULL OR NEW."done_at" IS NOT NULL OR NEW."withdrawn_at" IS NOT NULL THEN
      RAISE EXCEPTION 'a hse_action is added with what to do and by whom, not ended' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    IF "public"."hse_event_is_cancelled"(NEW."event_id") THEN
      RAISE EXCEPTION 'a cancelled hse_event takes no hse_action' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF "public"."purging_organization"(OLD."organization_id") THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'hse_actions are never deleted' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF (OLD."owner_id" IS NOT NULL AND NEW."owner_id" IS NULL AND to_jsonb(NEW) - 'owner_id' = to_jsonb(OLD) - 'owner_id')
     OR (OLD."created_by_id" IS NOT NULL AND NEW."created_by_id" IS NULL AND to_jsonb(NEW) - 'created_by_id' = to_jsonb(OLD) - 'created_by_id')
     OR (OLD."done_by_id" IS NOT NULL AND NEW."done_by_id" IS NULL AND to_jsonb(NEW) - 'done_by_id' = to_jsonb(OLD) - 'done_by_id')
     OR (OLD."withdrawn_by_id" IS NOT NULL AND NEW."withdrawn_by_id" IS NULL AND to_jsonb(NEW) - 'withdrawn_by_id' = to_jsonb(OLD) - 'withdrawn_by_id') THEN
    RETURN NEW;
  END IF;
  IF "public"."anonymising_hse_event"(OLD."event_id")
     AND to_jsonb(NEW) - ARRAY['text', 'withdraw_reason'] = to_jsonb(OLD) - ARRAY['text', 'withdraw_reason']
     AND NEW."text" IS NULL AND NEW."withdraw_reason" IS NULL THEN
    RETURN NEW;
  END IF;
  IF OLD."done_at" IS NOT NULL OR OLD."withdrawn_at" IS NOT NULL THEN
    RAISE EXCEPTION 'a hse_action done or withdrawn is never changed' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF to_jsonb(NEW) - "ends" IS DISTINCT FROM to_jsonb(OLD) - "ends"
     OR (NEW."done_at" IS NULL OR NEW."done_by_id" IS NULL)
        AND (NEW."withdrawn_at" IS NULL OR NEW."withdrawn_by_id" IS NULL OR NEW."withdraw_reason" IS NULL) THEN
    RAISE EXCEPTION 'a hse_action is only ever done, or withdrawn with why' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF "public"."hse_event_is_cancelled"(OLD."event_id") THEN
    RAISE EXCEPTION 'the hse_actions of a cancelled hse_event are never changed' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "tg_hse_actions_frozen"
    BEFORE INSERT OR UPDATE OR DELETE ON "public"."hse_actions"
    FOR EACH ROW EXECUTE FUNCTION "public"."hse_action_frozen"();

-- A closing is kept as written, the same three exceptions.
CREATE FUNCTION "public"."hse_event_closing_frozen"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."reason" IS NULL OR NEW."by_id" IS NULL THEN
      RAISE EXCEPTION 'a hse_event is closed by someone, with why' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    IF "public"."hse_event_is_cancelled"(NEW."event_id") THEN
      RAISE EXCEPTION 'a cancelled hse_event is never closed' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF "public"."purging_organization"(OLD."organization_id") THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'hse_event_closings are never deleted' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD."by_id" IS NOT NULL AND NEW."by_id" IS NULL AND to_jsonb(NEW) - 'by_id' = to_jsonb(OLD) - 'by_id' THEN
    RETURN NEW;
  END IF;
  IF "public"."anonymising_hse_event"(OLD."event_id") AND NEW."reason" IS NULL AND to_jsonb(NEW) - 'reason' = to_jsonb(OLD) - 'reason' THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'a hse_event_closing is never changed' USING ERRCODE = 'integrity_constraint_violation';
END;
$$;

CREATE TRIGGER "tg_hse_event_closings_frozen"
    BEFORE INSERT OR UPDATE OR DELETE ON "public"."hse_event_closings"
    FOR EACH ROW EXECUTE FUNCTION "public"."hse_event_closing_frozen"();
