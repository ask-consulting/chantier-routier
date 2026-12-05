-- Accepting an invitation takes, beside its link, a code sent to the invited
-- address on request (ticket #126): the link can be shared, the code cannot.
-- Only an HMAC of the code is kept, bound to the invitation; it lasts 15
-- minutes, allows 5 wrong tries, and at most 3 are sent an hour, 10 in all.
--
-- The new subject value cannot be used in the transaction that adds it, so its
-- template is seeded by the next migration.
ALTER TYPE "notification"."notification_subject" ADD VALUE 'invitation_code';

ALTER TABLE "identity"."invitations"
  ADD COLUMN "code_hash" TEXT,
  ADD COLUMN "code_expires_at" TIMESTAMP(3),
  ADD COLUMN "code_attempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "codes_sent" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "code_sent_at" TIMESTAMP(3)[] NOT NULL DEFAULT ARRAY[]::TIMESTAMP(3)[];
