/**
 * The integration suite writes, deletes and races on the database it is given.
 * It runs only where that database is a throwaway: the CI's Postgres service,
 * or one a developer started for the purpose — never a shared or hosted one.
 */
const url = process.env.DATABASE_URL ?? '';
const host = (() => {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
})();

if (process.env.CHANTIA_INT_DB !== 'throwaway' || !['localhost', '127.0.0.1', 'postgres'].includes(host)) {
  throw new Error(
    'Integration tests need a throwaway local database: set CHANTIA_INT_DB=throwaway and point ' +
      'DATABASE_URL at localhost, 127.0.0.1 or the CI service "postgres". Refusing to run against ' +
      `"${host || 'an unreadable URL'}".`,
  );
}
