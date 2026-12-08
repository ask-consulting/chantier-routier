-- D2 (docs/21): what a closed month paid to correct an earlier closed one, by
-- worker and by the month corrected. A difference is worked out against all
-- that was frozen — these rows included — so it is never paid twice.
CREATE TABLE "public"."payroll_month_regularizations" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "payroll_month_id" UUID NOT NULL,
    "worker_id" UUID NOT NULL,
    "source_month" CHAR(7) NOT NULL,
    "amount" BIGINT NOT NULL,
    CONSTRAINT "pk_payroll_month_regularizations" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "uq_payroll_month_regularizations_month_worker_source" ON "public"."payroll_month_regularizations"("payroll_month_id", "worker_id", "source_month");
CREATE INDEX "ix_payroll_month_regularizations_organization_id" ON "public"."payroll_month_regularizations"("organization_id");
CREATE INDEX "ix_payroll_month_regularizations_worker_id" ON "public"."payroll_month_regularizations"("worker_id");

-- RESTRICT, as the rest of a closed month: what was paid never loses its month nor its worker.
ALTER TABLE "public"."payroll_month_regularizations" ADD CONSTRAINT "fk_payroll_month_regularizations_payroll_months" FOREIGN KEY ("payroll_month_id") REFERENCES "public"."payroll_months"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."payroll_month_regularizations" ADD CONSTRAINT "fk_payroll_month_regularizations_workers" FOREIGN KEY ("worker_id") REFERENCES "public"."workers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Frozen with its month, by the same trigger: only the demonstration's purge deletes it.
CREATE TRIGGER "tg_payroll_month_regularizations_frozen" BEFORE UPDATE OR DELETE ON "public"."payroll_month_regularizations"
    FOR EACH ROW EXECUTE FUNCTION "public"."payroll_month_frozen"();
