-- A correction of the roll call keeps the day's absence too, before and after
-- (docs/21, step B): a whole day taken off by « Present » is traced, and the
-- accountant counts it from the traces. Rows written before have no absence
-- on either side, which is true: absences were not typed then.
ALTER TABLE "public"."timesheet_corrections"
    ADD COLUMN "previous_absence" "public"."absence_kind",
    ADD COLUMN "previous_absence_part" "public"."absence_part",
    ADD COLUMN "absence" "public"."absence_kind",
    ADD COLUMN "absence_part" "public"."absence_part",
    ADD CONSTRAINT "ck_timesheet_corrections_previous_absence_part" CHECK (("previous_absence" IS NULL) = ("previous_absence_part" IS NULL)),
    ADD CONSTRAINT "ck_timesheet_corrections_previous_absence_full" CHECK ("previous_absence" IS NULL OR "previous_absence_part" = 'half' OR "previous_present" = false),
    ADD CONSTRAINT "ck_timesheet_corrections_absence_part" CHECK (("absence" IS NULL) = ("absence_part" IS NULL)),
    ADD CONSTRAINT "ck_timesheet_corrections_absence_full" CHECK ("absence" IS NULL OR "absence_part" = 'half' OR "present" = false);
