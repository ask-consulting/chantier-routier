DROP TABLE "public"."activity_tracking";
DROP TRIGGER "tg_activity_events_frozen" ON "public"."activity_events";
DROP FUNCTION "public"."activity_event_frozen"();
DROP TABLE "public"."activity_events";
