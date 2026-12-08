import assert from 'node:assert/strict';
import { test } from 'node:test';
import { partialUniqueIndexes, statements } from './migration-sql.mjs';

const SQL = `
-- A comment; with a semicolon, as one may be written.
CREATE TABLE "public"."t" (
    "id" UUID NOT NULL, -- the key; never null
    "n" TEXT
);
-- Unique while set; those without one may repeat.
CREATE UNIQUE INDEX "uq_t_n" ON "public"."t"("n")
  WHERE "n" IS NOT NULL;
CREATE UNIQUE INDEX "uq_t_id" ON "public"."t"("id");
`;

test('a semicolon in a comment never splits a statement', () => {
  assert.deepEqual(statements(SQL), [
    'CREATE TABLE "public"."t" ( "id" UUID NOT NULL, "n" TEXT )',
    'CREATE UNIQUE INDEX "uq_t_n" ON "public"."t"("n") WHERE "n" IS NOT NULL',
    'CREATE UNIQUE INDEX "uq_t_id" ON "public"."t"("id")',
  ]);
});

test('finds a partial unique index written under a comment holding a semicolon, and only partial ones', () => {
  assert.deepEqual(partialUniqueIndexes(SQL), ['uq_t_n']);
});
