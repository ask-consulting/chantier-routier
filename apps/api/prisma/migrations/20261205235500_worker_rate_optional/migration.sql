-- A worker can be added before their rate is known, by somebody who does not
-- read the company's budget: the rate is then still to be set.
ALTER TABLE "public"."workers" ALTER COLUMN "hourly_rate" DROP NOT NULL;
