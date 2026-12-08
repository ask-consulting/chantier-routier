-- What a person who paid from their own pocket was paid back (docs/21, step E).

CREATE TYPE "public"."reimbursement_via" AS ENUM ('hand', 'payroll');

CREATE TABLE "public"."expense_reimbursements" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "amount" BIGINT NOT NULL,
    "paid_on" DATE NOT NULL,
    "via" "public"."reimbursement_via" NOT NULL,
    "worker_id" UUID,
    "client_id" UUID NOT NULL,
    "by_id" UUID NOT NULL,
    "by_label" TEXT NOT NULL,
    "cancelled_at" TIMESTAMP(3),
    "cancelled_by_id" UUID,
    "cancelled_by_label" TEXT,
    "cancel_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pk_expense_reimbursements" PRIMARY KEY ("id"),
    -- Above zero: a paying back pays something.
    CONSTRAINT "ck_expense_reimbursements_amount" CHECK ("amount" > 0),
    -- Not before `REIMBURSEMENT_EARLIEST_DAY` (shared): a day mistyped by years is refused.
    CONSTRAINT "ck_expense_reimbursements_paid_on" CHECK ("paid_on" >= DATE '2020-01-01'),
    -- Through the pay, and only then, a worker's: whose pay carries it.
    CONSTRAINT "ck_expense_reimbursements_worker" CHECK (("via" = 'payroll') = ("worker_id" IS NOT NULL)),
    -- Cancelled whole: when, by whom, why — or not at all.
    CONSTRAINT "ck_expense_reimbursements_cancelled" CHECK (
        ("cancelled_at" IS NULL AND "cancelled_by_id" IS NULL AND "cancelled_by_label" IS NULL AND "cancel_reason" IS NULL)
        OR ("cancelled_at" IS NOT NULL AND "cancelled_by_id" IS NOT NULL AND "cancelled_by_label" IS NOT NULL AND "cancel_reason" IS NOT NULL)
    )
);

CREATE UNIQUE INDEX "uq_expense_reimbursements_organization_id_client_id" ON "public"."expense_reimbursements"("organization_id", "client_id");
CREATE INDEX "ix_expense_reimbursements_organization_id_user_id" ON "public"."expense_reimbursements"("organization_id", "user_id");
CREATE INDEX "ix_expense_reimbursements_worker_id_paid_on" ON "public"."expense_reimbursements"("worker_id", "paid_on");

-- A worker of the same company (both columns), as `task_budgets` does for tasks: added on workers for it.
CREATE UNIQUE INDEX "uq_workers_id_organization_id" ON "public"."workers"("id", "organization_id");
ALTER TABLE "public"."expense_reimbursements" ADD CONSTRAINT "fk_expense_reimbursements_workers"
    FOREIGN KEY ("worker_id", "organization_id") REFERENCES "public"."workers"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Never changed but by its cancellation, once: amount, day, way, person and key stay as recorded.
CREATE FUNCTION "public"."expense_reimbursement_frozen"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- Only the demonstration's purge deletes one, as a closed month.
    IF "public"."purging_organization"(OLD."organization_id") THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'expense_reimbursements are never deleted' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD."cancelled_at" IS NOT NULL
     OR (NEW."id", NEW."organization_id", NEW."user_id", NEW."amount", NEW."paid_on", NEW."via", NEW."worker_id", NEW."client_id", NEW."by_id", NEW."by_label", NEW."created_at")
        IS DISTINCT FROM
        (OLD."id", OLD."organization_id", OLD."user_id", OLD."amount", OLD."paid_on", OLD."via", OLD."worker_id", OLD."client_id", OLD."by_id", OLD."by_label", OLD."created_at") THEN
    RAISE EXCEPTION 'an expense_reimbursement is only ever cancelled, once' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "tg_expense_reimbursements_frozen"
    BEFORE UPDATE OR DELETE ON "public"."expense_reimbursements"
    FOR EACH ROW EXECUTE FUNCTION "public"."expense_reimbursement_frozen"();
