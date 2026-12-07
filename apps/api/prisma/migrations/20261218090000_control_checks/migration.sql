-- The controls of a worksite's tasks, made on the site with photos (docs/02
-- §3.7). A check is never changed: a new one is added, the latest holds. Its
-- key (`client_id`) is unique in its company, so a check sent twice is recorded
-- once, recognised by a digest of the request as sent; a photo's file is
-- unique, so it belongs to one check only. Removed with its task; the file a
-- photo is: NO ACTION, as for the journal.
--
-- Composite keys: a check is of its task's company and worksite, a photo of
-- its check's company and a file of that company — and a task's budget of its task's company, a key
-- `task_budgets` lacked (20261217090000).

-- CreateEnum
CREATE TYPE "public"."control_result" AS ENUM ('accepted', 'refused');

-- DropForeignKey
ALTER TABLE "public"."task_budgets" DROP CONSTRAINT "fk_task_budgets_worksite_tasks";

-- CreateTable
CREATE TABLE "public"."control_checks" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "worksite_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "result" "public"."control_result" NOT NULL,
    "comment" TEXT,
    "checked_by_id" UUID NOT NULL,
    "checked_by_label" TEXT NOT NULL,
    "checked_at" TIMESTAMP(3) NOT NULL,
    "clock_adjusted" BOOLEAN NOT NULL DEFAULT false,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "client_id" UUID NOT NULL,
    "request_digest" TEXT NOT NULL,

    CONSTRAINT "pk_control_checks" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."control_check_photos" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "check_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pk_control_check_photos" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ix_control_checks_organization_id" ON "public"."control_checks"("organization_id");

-- CreateIndex
CREATE INDEX "ix_control_checks_task_id_received_at" ON "public"."control_checks"("task_id", "received_at");

-- CreateIndex
CREATE UNIQUE INDEX "uq_control_checks_organization_id_client_id" ON "public"."control_checks"("organization_id", "client_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_control_checks_id_organization_id" ON "public"."control_checks"("id", "organization_id");

-- CreateIndex
CREATE INDEX "ix_control_check_photos_organization_id" ON "public"."control_check_photos"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_control_check_photos_file_id" ON "public"."control_check_photos"("file_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_control_check_photos_check_id_position" ON "public"."control_check_photos"("check_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "uq_control_check_photos_file_id_organization_id" ON "public"."control_check_photos"("file_id", "organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_files_id_organization_id" ON "public"."files"("id", "organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_task_budgets_task_id_organization_id" ON "public"."task_budgets"("task_id", "organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_worksite_tasks_id_organization_id" ON "public"."worksite_tasks"("id", "organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_worksite_tasks_id_organization_id_worksite_id" ON "public"."worksite_tasks"("id", "organization_id", "worksite_id");

-- AddForeignKey
ALTER TABLE "public"."task_budgets" ADD CONSTRAINT "fk_task_budgets_worksite_tasks" FOREIGN KEY ("task_id", "organization_id") REFERENCES "public"."worksite_tasks"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."control_checks" ADD CONSTRAINT "fk_control_checks_worksite_tasks" FOREIGN KEY ("task_id", "organization_id", "worksite_id") REFERENCES "public"."worksite_tasks"("id", "organization_id", "worksite_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."control_check_photos" ADD CONSTRAINT "fk_control_check_photos_control_checks" FOREIGN KEY ("check_id", "organization_id") REFERENCES "public"."control_checks"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."control_check_photos" ADD CONSTRAINT "fk_control_check_photos_files" FOREIGN KEY ("file_id", "organization_id") REFERENCES "public"."files"("id", "organization_id") ON DELETE NO ACTION ON UPDATE CASCADE;
