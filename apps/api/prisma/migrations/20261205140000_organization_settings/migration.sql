-- The company's own facts, shown in Paramètres › Entreprise, and the history of
-- its consent to the AI assistant: rows are only ever added, so who agreed and
-- who withdrew can always be shown (docs/02, question 12).
-- AlterTable
ALTER TABLE "identity"."organizations" ADD COLUMN     "address" TEXT,
ADD COLUMN     "email" TEXT,
ADD COLUMN     "legal_name" TEXT,
ADD COLUMN     "phone" TEXT,
ADD COLUMN     "tax_id" TEXT;

-- CreateTable
CREATE TABLE "identity"."assistant_consents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "by_id" UUID,
    "by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pk_assistant_consents" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ix_assistant_consents_organization_id_created_at" ON "identity"."assistant_consents"("organization_id", "created_at");

-- AddForeignKey
ALTER TABLE "identity"."assistant_consents" ADD CONSTRAINT "fk_assistant_consents_organizations" FOREIGN KEY ("organization_id") REFERENCES "identity"."organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "identity"."assistant_consents" ADD CONSTRAINT "fk_assistant_consents_app_users" FOREIGN KEY ("by_id") REFERENCES "identity"."app_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

