// Reading a migration's SQL as statements — pure, so that it is tested on its
// own (`migration-sql.test.mjs`, run by `pnpm test:scripts`).

/**
 * The statements of a SQL text, each on one line: `--` comments taken out
 * first — a `;` in a comment never splits a statement — then split on `;`.
 * Migrations hold no `;` inside a string, nor a function body: none here
 * would be split right, and none is written.
 */
export const statements = (sql) =>
  sql
    .replace(/--[^\n]*/g, '')
    .split(';')
    .map((statement) => statement.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

/** The names of the partial unique indexes a SQL text creates (`CREATE UNIQUE INDEX … WHERE …`). */
export const partialUniqueIndexes = (sql) =>
  statements(sql).flatMap((statement) => {
    const match = /^CREATE UNIQUE INDEX "([^"]+)" .* WHERE /i.exec(statement);
    return match ? [match[1]] : [];
  });
