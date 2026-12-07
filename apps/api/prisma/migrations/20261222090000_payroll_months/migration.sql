-- docs/21, step D1: a month of pay closed, and what it froze. Never opened
-- again (no route updates or deletes these rows): a correction made after it
-- is a regularization of a later month (step D2). Amounts in millimes.

CREATE TABLE "public"."payroll_months" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    -- `YYYY-MM`, on the site's clock.
    "month" CHAR(7) NOT NULL,
    "closed_at" TIMESTAMP(3) NOT NULL,
    "closed_by_id" UUID NOT NULL,
    -- Who closed it, named as then, like every author label.
    "closed_by_label" TEXT NOT NULL,
    CONSTRAINT "pk_payroll_months" PRIMARY KEY ("id"),
    CONSTRAINT "ck_payroll_months_month" CHECK ("month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);
-- A month is closed once: two closings at once, one wins.
CREATE UNIQUE INDEX "uq_payroll_months_organization_id_month" ON "public"."payroll_months"("organization_id", "month");

-- One worker's line of a closed month, as it read when it closed.
CREATE TABLE "public"."payroll_month_lines" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "payroll_month_id" UUID NOT NULL,
    "worker_id" UUID NOT NULL,
    "worker_name" TEXT NOT NULL,
    "present_days" INTEGER NOT NULL,
    "hours" DECIMAL(8,2) NOT NULL,
    "extra_hours" DECIMAL(8,2) NOT NULL,
    "gross" BIGINT NOT NULL,
    "lump_sums" BIGINT NOT NULL,
    "reimbursements" BIGINT NOT NULL,
    "advances" BIGINT NOT NULL,
    "carried_owed" BIGINT NOT NULL,
    "regularization" BIGINT NOT NULL,
    "net" BIGINT NOT NULL,
    "owed_next" BIGINT NOT NULL,
    "unvalidated_days" INTEGER NOT NULL,
    "unrated_days" INTEGER NOT NULL,
    "pending_lump_sum_tasks" INTEGER NOT NULL,
    CONSTRAINT "pk_payroll_month_lines" PRIMARY KEY ("id"),
    CONSTRAINT "ck_payroll_month_lines_net" CHECK ("net" >= 0 AND "owed_next" >= 0)
);
CREATE UNIQUE INDEX "uq_payroll_month_lines_payroll_month_id_worker_id" ON "public"."payroll_month_lines"("payroll_month_id", "worker_id");
CREATE INDEX "ix_payroll_month_lines_organization_id" ON "public"."payroll_month_lines"("organization_id");
CREATE INDEX "ix_payroll_month_lines_worker_id" ON "public"."payroll_month_lines"("worker_id");

-- A lump sum paid in a closed month (docs/21, question 3): never paid again,
-- whatever its task does after — held here by the unique key, below the code.
CREATE TABLE "public"."payroll_month_lump_sums" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "payroll_month_id" UUID NOT NULL,
    "worker_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "task_label" TEXT NOT NULL,
    "worksite_name" TEXT NOT NULL,
    "completed_on" DATE NOT NULL,
    "amount" BIGINT NOT NULL,
    CONSTRAINT "pk_payroll_month_lump_sums" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "uq_payroll_month_lump_sums_organization_id_worker_id_task_id" ON "public"."payroll_month_lump_sums"("organization_id", "worker_id", "task_id");
CREATE INDEX "ix_payroll_month_lump_sums_payroll_month_id" ON "public"."payroll_month_lump_sums"("payroll_month_id");
CREATE INDEX "ix_payroll_month_lump_sums_task_id" ON "public"."payroll_month_lump_sums"("task_id");

-- RESTRICT everywhere: what was paid never loses its month, its worker, nor its task.
ALTER TABLE "public"."payroll_month_lines" ADD CONSTRAINT "fk_payroll_month_lines_payroll_months" FOREIGN KEY ("payroll_month_id") REFERENCES "public"."payroll_months"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."payroll_month_lines" ADD CONSTRAINT "fk_payroll_month_lines_workers" FOREIGN KEY ("worker_id") REFERENCES "public"."workers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."payroll_month_lump_sums" ADD CONSTRAINT "fk_payroll_month_lump_sums_payroll_months" FOREIGN KEY ("payroll_month_id") REFERENCES "public"."payroll_months"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."payroll_month_lump_sums" ADD CONSTRAINT "fk_payroll_month_lump_sums_workers" FOREIGN KEY ("worker_id") REFERENCES "public"."workers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."payroll_month_lump_sums" ADD CONSTRAINT "fk_payroll_month_lump_sums_worksite_tasks" FOREIGN KEY ("task_id") REFERENCES "public"."worksite_tasks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
