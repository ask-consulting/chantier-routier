-- A delivery may carry a photo of the supplier's delivery note: a `files` row
-- of kind `delivery_note`, read only through its delivery. One photo, one
-- delivery.
ALTER TABLE "public"."deliveries" ADD COLUMN "note_file_id" UUID;

CREATE UNIQUE INDEX "uq_deliveries_note_file_id" ON "public"."deliveries"("note_file_id");

ALTER TABLE "public"."deliveries" ADD CONSTRAINT "fk_deliveries_files" FOREIGN KEY ("note_file_id") REFERENCES "public"."files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
