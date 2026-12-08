-- A worker attached to the worksite itself, on no task: the guard, the driver,
-- the labourer « on the site ». Their days are costed on the worksite as
-- general costs (docs/02 §6). Paid by the day or the hour; the rate is frozen
-- when attached, in the currency's smallest unit, as on `task_workers`.
CREATE TABLE "public"."worksite_workers" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "worksite_id" UUID NOT NULL,
  "worker_id" UUID NOT NULL,
  "pay_mode" "public"."pay_mode" NOT NULL,
  "rate" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "pk_worksite_workers" PRIMARY KEY ("id"),
  CONSTRAINT "fk_worksite_workers_worksites" FOREIGN KEY ("worksite_id") REFERENCES "public"."worksites"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "fk_worksite_workers_workers" FOREIGN KEY ("worker_id") REFERENCES "public"."workers"("id") ON DELETE NO ACTION ON UPDATE CASCADE,
  -- The pay mode is checked here as well as in the API: a lump sum needs a task.
  CONSTRAINT "ck_worksite_workers_pay_mode" CHECK ("pay_mode" IN ('day', 'hour'))
);
CREATE UNIQUE INDEX "uq_worksite_workers_worksite_id_worker_id" ON "public"."worksite_workers"("worksite_id", "worker_id");
CREATE INDEX "ix_worksite_workers_organization_id" ON "public"."worksite_workers"("organization_id");
CREATE INDEX "ix_worksite_workers_worker_id" ON "public"."worksite_workers"("worker_id");
