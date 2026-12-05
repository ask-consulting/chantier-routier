-- Where along the road a task is to do its share of an item: the planned
-- side of the linear view. Metres from the origin, both or neither, in order.
ALTER TABLE "public"."task_contract_items"
    ADD COLUMN "planned_pk_start_m" INTEGER,
    ADD COLUMN "planned_pk_end_m" INTEGER,
    ADD CONSTRAINT "ck_task_contract_items_planned_pk_both_or_none"
        CHECK (("planned_pk_start_m" IS NULL) = ("planned_pk_end_m" IS NULL)),
    ADD CONSTRAINT "ck_task_contract_items_planned_pk_order"
        CHECK ("planned_pk_start_m" IS NULL OR ("planned_pk_start_m" >= 0 AND "planned_pk_end_m" >= "planned_pk_start_m"));
