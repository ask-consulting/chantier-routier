-- The chapters of a worksite's schedule (docs/28, step 3): « A – Chaussées »,
-- « B – Trottoirs ». Created by an import, from heading rows or a « Chapitre »
-- column, and each item may stand under one.
CREATE TABLE "public"."contract_sections" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "worksite_id" UUID NOT NULL,
    -- As printed (« A », « II »), or none: a heading without a number.
    "number" TEXT,
    "label" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pk_contract_sections" PRIMARY KEY ("id"),
    CONSTRAINT "ck_contract_sections_number" CHECK ("number" IS NULL OR ("number" = btrim("number") AND char_length("number") BETWEEN 1 AND 30)),
    CONSTRAINT "ck_contract_sections_label" CHECK ("label" = btrim("label") AND char_length("label") BETWEEN 1 AND 500)
);

CREATE INDEX "ix_contract_sections_organization_id" ON "public"."contract_sections"("organization_id");
CREATE INDEX "ix_contract_sections_worksite_id_position" ON "public"."contract_sections"("worksite_id", "position");
-- Two chapters of one worksite never share a number, those without one are matched by their label.
CREATE UNIQUE INDEX "uq_contract_sections_worksite_id_number" ON "public"."contract_sections"("worksite_id", "number")
  WHERE "number" IS NOT NULL;
-- What an item's key names: the chapter of its own company and worksite, never another's.
CREATE UNIQUE INDEX "uq_contract_sections_id_organization_id_worksite_id" ON "public"."contract_sections"("id", "organization_id", "worksite_id");

ALTER TABLE "public"."contract_sections" ADD CONSTRAINT "fk_contract_sections_worksites"
    FOREIGN KEY ("worksite_id") REFERENCES "public"."worksites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "public"."contract_items" ADD COLUMN "section_id" UUID;
CREATE INDEX "ix_contract_items_section_id" ON "public"."contract_items"("section_id");
-- Restrict: a chapter with items stays, and the company and the worksite are the item's own.
ALTER TABLE "public"."contract_items" ADD CONSTRAINT "fk_contract_items_contract_sections"
    FOREIGN KEY ("section_id", "organization_id", "worksite_id") REFERENCES "public"."contract_sections"("id", "organization_id", "worksite_id") ON DELETE RESTRICT ON UPDATE CASCADE;
