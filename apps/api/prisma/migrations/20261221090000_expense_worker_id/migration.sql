-- docs/21 §3, step C: the worker an advance is given to, deducted from their
-- pay of its month. Null on every other expense, and on the advances from
-- before — no backfill: they stay out of the pay (`unassignedAdvances`).
ALTER TABLE "public"."expenses" ADD COLUMN "worker_id" UUID;

-- A plain foreign key, as `task_id`: the worker being of the caller's
-- company, and once on this worksite, is checked by the handler. RESTRICT:
-- a worker is never deleted for real (`workers.deleted_at`), and an advance
-- never loses whom it was given to.
ALTER TABLE "public"."expenses" ADD CONSTRAINT "fk_expenses_workers" FOREIGN KEY ("worker_id") REFERENCES "public"."workers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A worker's advances of a month, for the pay.
CREATE INDEX "ix_expenses_worker_id" ON "public"."expenses"("worker_id");
