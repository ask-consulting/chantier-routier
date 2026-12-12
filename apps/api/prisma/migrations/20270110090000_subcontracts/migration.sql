-- Subcontracting (docs/35): work a worksite entrusts to a supplier, its
-- progress as stated, its amendments. A subcontractor is a supplier.

-- The composite key from a contract to its supplier needs it (true already: id is unique)
CREATE UNIQUE INDEX "uq_suppliers_id_organization_id" ON "public"."suppliers"("id", "organization_id");

CREATE TABLE "public"."subcontracts" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "worksite_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "amount" BIGINT NOT NULL,
    "retention_rate_bp" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "request_id" UUID NOT NULL,
    -- What was asked under the key (SHA-256): the contract changes later, this does not
    "request_digest" TEXT NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "pk_subcontracts" PRIMARY KEY ("id"),
    CONSTRAINT "ck_subcontracts_amount" CHECK ("amount" BETWEEN 1 AND 1000000000000),
    CONSTRAINT "ck_subcontracts_retention" CHECK ("retention_rate_bp" BETWEEN 0 AND 10000),
    CONSTRAINT "ck_subcontracts_label" CHECK (char_length(btrim("label")) BETWEEN 1 AND 200),
    CONSTRAINT "ck_subcontracts_version" CHECK ("version" >= 1),
    CONSTRAINT "ck_subcontracts_request_digest" CHECK ("request_digest" ~ '^[0-9a-f]{64}$')
);
CREATE UNIQUE INDEX "uq_subcontracts_id_organization_id_worksite_id" ON "public"."subcontracts"("id", "organization_id", "worksite_id");
CREATE UNIQUE INDEX "uq_subcontracts_organization_id_request_id" ON "public"."subcontracts"("organization_id", "request_id");
CREATE INDEX "ix_subcontracts_worksite_id" ON "public"."subcontracts"("worksite_id");
-- The same company's worksite, the same company's supplier: never another's
ALTER TABLE "public"."subcontracts" ADD CONSTRAINT "fk_subcontracts_worksites"
    FOREIGN KEY ("worksite_id", "organization_id") REFERENCES "public"."worksites"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."subcontracts" ADD CONSTRAINT "fk_subcontracts_suppliers"
    FOREIGN KEY ("supplier_id", "organization_id") REFERENCES "public"."suppliers"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."subcontracts" ADD CONSTRAINT "fk_subcontracts_created_by"
    FOREIGN KEY ("created_by_id") REFERENCES "identity"."app_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- The lowest lines of the planning a contract covers, of its own worksite
CREATE TABLE "public"."subcontract_tasks" (
    "subcontract_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "worksite_id" UUID NOT NULL,
    CONSTRAINT "pk_subcontract_tasks" PRIMARY KEY ("subcontract_id", "task_id")
);
CREATE INDEX "ix_subcontract_tasks_task_id" ON "public"."subcontract_tasks"("task_id");
ALTER TABLE "public"."subcontract_tasks" ADD CONSTRAINT "fk_subcontract_tasks_subcontracts"
    FOREIGN KEY ("subcontract_id", "organization_id", "worksite_id") REFERENCES "public"."subcontracts"("id", "organization_id", "worksite_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "public"."subcontract_tasks" ADD CONSTRAINT "fk_subcontract_tasks_worksite_tasks"
    FOREIGN KEY ("task_id", "organization_id", "worksite_id") REFERENCES "public"."worksite_tasks"("id", "organization_id", "worksite_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A statement: the contract done at percent, cumulative, on a day. Its amount
-- is worked out once and kept: an amendment later never rewrites it.
CREATE TABLE "public"."subcontract_statements" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "worksite_id" UUID NOT NULL,
    "subcontract_id" UUID NOT NULL,
    "percent" INTEGER NOT NULL,
    "amount" BIGINT NOT NULL,
    "stated_on" DATE NOT NULL,
    "reason" TEXT,
    "by_id" UUID,
    "request_id" UUID NOT NULL,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "pk_subcontract_statements" PRIMARY KEY ("id"),
    CONSTRAINT "ck_subcontract_statements_percent" CHECK ("percent" BETWEEN 0 AND 100),
    CONSTRAINT "ck_subcontract_statements_amount" CHECK ("amount" >= 0),
    CONSTRAINT "ck_subcontract_statements_reason" CHECK ("reason" IS NULL OR char_length(btrim("reason")) BETWEEN 1 AND 500)
);
CREATE INDEX "ix_subcontract_statements_subcontract_id_received_at" ON "public"."subcontract_statements"("subcontract_id", "received_at");
CREATE UNIQUE INDEX "uq_subcontract_statements_organization_id_request_id" ON "public"."subcontract_statements"("organization_id", "request_id");
ALTER TABLE "public"."subcontract_statements" ADD CONSTRAINT "fk_subcontract_statements_subcontracts"
    FOREIGN KEY ("subcontract_id", "organization_id", "worksite_id") REFERENCES "public"."subcontracts"("id", "organization_id", "worksite_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."subcontract_statements" ADD CONSTRAINT "fk_subcontract_statements_by"
    FOREIGN KEY ("by_id") REFERENCES "identity"."app_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- An amendment: the amount before and after, and why. request_id stays
-- nullable until an amendment's creation carries one in shared, and turns
-- NOT NULL in the migration that brings it there.
CREATE TABLE "public"."subcontract_amendments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "worksite_id" UUID NOT NULL,
    "subcontract_id" UUID NOT NULL,
    "previous_amount" BIGINT NOT NULL,
    "amount" BIGINT NOT NULL,
    "reason" TEXT NOT NULL,
    "by_id" UUID,
    "request_id" UUID,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "pk_subcontract_amendments" PRIMARY KEY ("id"),
    CONSTRAINT "ck_subcontract_amendments_amount" CHECK ("amount" BETWEEN 1 AND 1000000000000 AND "previous_amount" > 0),
    CONSTRAINT "ck_subcontract_amendments_reason" CHECK (char_length(btrim("reason")) BETWEEN 1 AND 500)
);
CREATE INDEX "ix_subcontract_amendments_subcontract_id_at" ON "public"."subcontract_amendments"("subcontract_id", "at");
CREATE UNIQUE INDEX "uq_subcontract_amendments_organization_id_request_id" ON "public"."subcontract_amendments"("organization_id", "request_id");
ALTER TABLE "public"."subcontract_amendments" ADD CONSTRAINT "fk_subcontract_amendments_subcontracts"
    FOREIGN KEY ("subcontract_id", "organization_id", "worksite_id") REFERENCES "public"."subcontracts"("id", "organization_id", "worksite_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."subcontract_amendments" ADD CONSTRAINT "fk_subcontract_amendments_by"
    FOREIGN KEY ("by_id") REFERENCES "identity"."app_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A payment stays an expense: the contract it pays, if any, of its own worksite
ALTER TABLE "public"."expenses" ADD COLUMN "subcontract_id" UUID;
CREATE INDEX "ix_expenses_subcontract_id" ON "public"."expenses"("subcontract_id");
ALTER TABLE "public"."expenses" ADD CONSTRAINT "fk_expenses_subcontracts"
    FOREIGN KEY ("subcontract_id", "organization_id", "worksite_id") REFERENCES "public"."subcontracts"("id", "organization_id", "worksite_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "public"."expenses" ADD CONSTRAINT "ck_expenses_subcontract_type"
    CHECK ("subcontract_id" IS NULL OR "type" = 'subcontracting');

-- Statements and amendments are never changed, never deleted. Two exceptions,
-- exactly: an account erased sets its author to null, every other column the
-- same, and the demonstration's purge.
CREATE FUNCTION "public"."subcontract_statement_frozen"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF "public"."purging_organization"(OLD."organization_id") THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'subcontract_statements are never deleted' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD."by_id" IS NOT NULL AND NEW."by_id" IS NULL
     AND (NEW."id", NEW."organization_id", NEW."worksite_id", NEW."subcontract_id", NEW."percent", NEW."amount", NEW."stated_on", NEW."reason", NEW."request_id", NEW."received_at")
         IS NOT DISTINCT FROM
         (OLD."id", OLD."organization_id", OLD."worksite_id", OLD."subcontract_id", OLD."percent", OLD."amount", OLD."stated_on", OLD."reason", OLD."request_id", OLD."received_at") THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'a subcontract_statement is never changed' USING ERRCODE = 'integrity_constraint_violation';
END;
$$;

CREATE TRIGGER "tg_subcontract_statements_frozen"
    BEFORE UPDATE OR DELETE ON "public"."subcontract_statements"
    FOR EACH ROW EXECUTE FUNCTION "public"."subcontract_statement_frozen"();

CREATE FUNCTION "public"."subcontract_amendment_frozen"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF "public"."purging_organization"(OLD."organization_id") THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'subcontract_amendments are never deleted' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD."by_id" IS NOT NULL AND NEW."by_id" IS NULL
     AND (NEW."id", NEW."organization_id", NEW."worksite_id", NEW."subcontract_id", NEW."previous_amount", NEW."amount", NEW."reason", NEW."request_id", NEW."at")
         IS NOT DISTINCT FROM
         (OLD."id", OLD."organization_id", OLD."worksite_id", OLD."subcontract_id", OLD."previous_amount", OLD."amount", OLD."reason", OLD."request_id", OLD."at") THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'a subcontract_amendment is never changed' USING ERRCODE = 'integrity_constraint_violation';
END;
$$;

CREATE TRIGGER "tg_subcontract_amendments_frozen"
    BEFORE UPDATE OR DELETE ON "public"."subcontract_amendments"
    FOR EACH ROW EXECUTE FUNCTION "public"."subcontract_amendment_frozen"();
