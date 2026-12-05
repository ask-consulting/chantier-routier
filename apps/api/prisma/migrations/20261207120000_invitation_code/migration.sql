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

-- Resends of a link: at most 5 an hour, or resending would reset the code's
-- limits as often as one likes.
ALTER TABLE "identity"."invitations" ADD COLUMN "reissued_at" TIMESTAMP(3)[] NOT NULL DEFAULT ARRAY[]::TIMESTAMP(3)[];

-- Wrong codes tried for an address invited by a company, whatever its link,
-- invitation or account: at most 20 in 24 hours. Keyed by the company and an
-- HMAC of the normalized address (never the address): one company's tries
-- never weigh on another's invitation. Tied to no row — no foreign key, no
-- cascade — so that deleting the account and inviting the address again
-- starts nothing over. Reset only by its 24-hour window, or by one of the
-- company's administrators, at most once a day.
CREATE TABLE "identity"."invitation_code_failures" (
    "organization_id" UUID NOT NULL,
    "address_key" TEXT NOT NULL,
    "failures" INTEGER NOT NULL DEFAULT 0,
    "since" TIMESTAMP(3),
    "last_reset_at" TIMESTAMP(3),

    CONSTRAINT "pk_invitation_code_failures" PRIMARY KEY ("organization_id", "address_key")
);
