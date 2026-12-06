-- The site journal, step 1 (docs/19): a page per worksite and day — its
-- weather and its closing — its notes, and their photos. A day has a row from
-- its first weather, note or closing; before, it reads as an empty page. The
-- day's facts are never stored: they are worked out at each read.
--
-- A note is never edited nor deleted: withdrawn, it stays. Its key
-- (`client_id`) is unique in its company, so a note sent twice is recorded
-- once, and recognised by a digest of the request as sent (`request_digest`),
-- since what is stored is brought within bounds; a photo's file is unique, so
-- it belongs to one note only.
--
-- The correction a note cites, and the file a photo is: NO ACTION, checked at
-- the end of the statement — a claimed file cannot be deleted, yet a worksite
-- removed in one cascade takes its notes and their files together.

-- CreateEnum
CREATE TYPE "public"."journal_weather" AS ENUM ('sunny', 'cloudy', 'rain', 'storm', 'wind', 'heat');

-- CreateEnum
CREATE TYPE "public"."journal_entry_kind" AS ENUM ('work_done', 'incident', 'visit', 'note');

-- CreateTable
CREATE TABLE "public"."journal_days" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "worksite_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "weather" "public"."journal_weather",
    "bad_weather_day" BOOLEAN NOT NULL DEFAULT false,
    "bad_weather_reason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "closed_at" TIMESTAMP(3),
    "closed_by_id" UUID,
    "closed_by_label" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pk_journal_days" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."journal_entries" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "worksite_id" UUID NOT NULL,
    "day_id" UUID NOT NULL,
    "kind" "public"."journal_entry_kind" NOT NULL,
    "text" TEXT NOT NULL,
    "task_id" UUID,
    "task_dropped" BOOLEAN NOT NULL DEFAULT false,
    "corrects_entry_id" UUID,
    "author_id" UUID NOT NULL,
    "author_label" TEXT NOT NULL,
    "noted_at" TIMESTAMP(3) NOT NULL,
    "clock_adjusted" BOOLEAN NOT NULL DEFAULT false,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "late" BOOLEAN NOT NULL DEFAULT false,
    "withdrawn_at" TIMESTAMP(3),
    "withdrawn_by_id" UUID,
    "withdrawn_by_label" TEXT,
    "withdrawn_reason" TEXT,
    "client_id" UUID,
    "request_digest" TEXT,

    CONSTRAINT "pk_journal_entries" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."journal_entry_photos" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "entry_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pk_journal_entry_photos" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ix_journal_days_organization_id" ON "public"."journal_days"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_journal_days_worksite_id_date" ON "public"."journal_days"("worksite_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "uq_journal_days_id_worksite_id" ON "public"."journal_days"("id", "worksite_id");

-- CreateIndex
CREATE INDEX "ix_journal_entries_organization_id" ON "public"."journal_entries"("organization_id");

-- CreateIndex
CREATE INDEX "ix_journal_entries_worksite_id" ON "public"."journal_entries"("worksite_id");

-- CreateIndex
CREATE INDEX "ix_journal_entries_day_id" ON "public"."journal_entries"("day_id");

-- CreateIndex
CREATE INDEX "ix_journal_entries_task_id" ON "public"."journal_entries"("task_id");

-- CreateIndex
CREATE INDEX "ix_journal_entries_corrects_entry_id" ON "public"."journal_entries"("corrects_entry_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_journal_entries_organization_id_client_id" ON "public"."journal_entries"("organization_id", "client_id");

-- CreateIndex
CREATE INDEX "ix_journal_entry_photos_organization_id" ON "public"."journal_entry_photos"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_journal_entry_photos_file_id" ON "public"."journal_entry_photos"("file_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_journal_entry_photos_entry_id_position" ON "public"."journal_entry_photos"("entry_id", "position");

-- AddForeignKey
ALTER TABLE "public"."journal_days" ADD CONSTRAINT "fk_journal_days_worksites" FOREIGN KEY ("worksite_id") REFERENCES "public"."worksites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."journal_entries" ADD CONSTRAINT "fk_journal_entries_worksites" FOREIGN KEY ("worksite_id") REFERENCES "public"."worksites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."journal_entries" ADD CONSTRAINT "fk_journal_entries_journal_days" FOREIGN KEY ("day_id", "worksite_id") REFERENCES "public"."journal_days"("id", "worksite_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."journal_entries" ADD CONSTRAINT "fk_journal_entries_worksite_tasks" FOREIGN KEY ("task_id") REFERENCES "public"."worksite_tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."journal_entries" ADD CONSTRAINT "fk_journal_entries_corrects" FOREIGN KEY ("corrects_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."journal_entry_photos" ADD CONSTRAINT "fk_journal_entry_photos_journal_entries" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."journal_entry_photos" ADD CONSTRAINT "fk_journal_entry_photos_files" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
