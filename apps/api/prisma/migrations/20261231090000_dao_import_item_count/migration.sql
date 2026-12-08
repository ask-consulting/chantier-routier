-- A draft's lines, counted when its proposal is kept: the list shows them
-- without loading the proposal, which may hold thousands of lines (docs/29).
-- Written in the same statement as the proposal, never apart: the check holds
-- them together.
ALTER TABLE "public"."dao_imports" ADD COLUMN "item_count" INTEGER;

ALTER TABLE "public"."dao_imports" ADD CONSTRAINT "ck_dao_imports_item_count"
    CHECK (("proposal" IS NULL) = ("item_count" IS NULL) AND ("item_count" IS NULL OR "item_count" BETWEEN 0 AND 2000));
