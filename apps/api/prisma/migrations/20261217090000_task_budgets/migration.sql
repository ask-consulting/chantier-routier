-- A task's budget, by cost post (docs/20, question 1): five amounts in
-- millimes, each optional, none negative. A row from the first entry; its
-- version goes up at each change, the condition of the next one. Removed with
-- its task.

-- CreateTable
CREATE TABLE "public"."task_budgets" (
    "task_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "labor" BIGINT,
    "materials" BIGINT,
    "equipment" BIGINT,
    "subcontracting" BIGINT,
    "other" BIGINT,
    "version" INTEGER NOT NULL,
    "updated_by_id" UUID NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pk_task_budgets" PRIMARY KEY ("task_id")
);

-- CreateIndex
CREATE INDEX "ix_task_budgets_organization_id" ON "public"."task_budgets"("organization_id");

-- AddForeignKey
ALTER TABLE "public"."task_budgets" ADD CONSTRAINT "fk_task_budgets_worksite_tasks" FOREIGN KEY ("task_id") REFERENCES "public"."worksite_tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "public"."task_budgets"
  ADD CONSTRAINT "ck_task_budgets_amounts" CHECK (
    COALESCE("labor", 0) BETWEEN 0 AND 1000000000000
    AND COALESCE("materials", 0) BETWEEN 0 AND 1000000000000
    AND COALESCE("equipment", 0) BETWEEN 0 AND 1000000000000
    AND COALESCE("subcontracting", 0) BETWEEN 0 AND 1000000000000
    AND COALESCE("other", 0) BETWEEN 0 AND 1000000000000
  ),
  ADD CONSTRAINT "ck_task_budgets_version" CHECK ("version" >= 1);
