// Fails when the database the migrations built and schema.prisma disagree —
// except for the two differences Prisma cannot express, which are expected:
//
//   1. a default set in the database that the schema leaves to the client
//      (`@default(uuid())` on ids, arrays and timestamps written by SQL);
//   2. a partial unique index (`CREATE UNIQUE INDEX … WHERE …`): the schema
//      cannot say WHERE, so Prisma always wants to create the plain one.
//
// The partial indexes are read from the migrations themselves, so a new one is
// tolerated without touching this file; anything else is drift, and fails.
// They are counted here, by this script: `prisma migrate diff` does not see a
// partial index at all, so a missing one is never said by Prisma itself.
// Comments are taken out before the SQL is split (`migration-sql.mjs`): a `;`
// in a comment once hid a partial index, the count one short and no failure.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { partialUniqueIndexes, statements } from './migration-sql.mjs';

const migrations = 'prisma/migrations';
const partial = new Set(
  readdirSync(migrations, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((folder) => partialUniqueIndexes(readFileSync(join(migrations, folder.name, 'migration.sql'), 'utf8'))),
);

const diff = execFileSync(
  'pnpm',
  ['exec', 'prisma', 'migrate', 'diff', '--from-schema-datasource', 'prisma/schema.prisma', '--to-schema-datamodel', 'prisma/schema.prisma', '--script'],
  { encoding: 'utf8' },
);

const expected = (statement) => {
  const index = /^CREATE UNIQUE INDEX "([^"]+)"/i.exec(statement);
  if (index) return partial.has(index[1]);
  const table = /^ALTER TABLE "[^"]+"(?:\."[^"]+")? (.*)$/i.exec(statement);
  if (table) return table[1].split(/,\s*/).every((clause) => /^ALTER COLUMN "[^"]+" DROP DEFAULT$/i.test(clause));
  return false;
};

const drift = statements(diff).filter((statement) => !expected(statement));
if (drift.length > 0) {
  console.error('Migrations and schema.prisma disagree:\n');
  for (const statement of drift) console.error(`  ${statement};`);
  process.exit(1);
}
console.log(`No drift (${partial.size} partial unique indexes and database-side defaults expected).`);
