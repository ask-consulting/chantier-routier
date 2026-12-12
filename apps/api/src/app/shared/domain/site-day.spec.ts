import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** The current instant: `new Date()`, `new Date(Date.now() + …)`, or a `now` handed down. */
const NOW = String.raw`(?:newDate\((?:Date\.now\(\)[^()]*)?\)|\bnow|Date\.now\(\))`;
/** Its day cut from the UTC text, or given to one of the helpers that cut it. */
const CODE = new RegExp(String.raw`${NOW}\)*\.toISOString\(\)\.(?:slice|substring|substr|split)\(|(?:\b|[a-z])[dD]ay(?:Of)?\(${NOW}\)`);
/** The database's own day, which is UTC's. `(now() AT TIME ZONE 'Africa/Tunis')::date` is the site's. */
const SQL = /\bcurrent_date\b|(?:now\(\)|current_timestamp|localtimestamp)\)*::date|\bdate\((?:now\(\)|current_timestamp)|cast\((?:now\(\)|current_timestamp)asdate\)|date_trunc\('day',(?:now\(\)|current_timestamp)\)/i;

/** Without the line breaks and spaces: a call cut over several lines is the same call. */
const tight = (text: string) => text.replace(/\s+/g, '');
/** `siteToday(now)`, `tunisDay(now)`: the site's clock. */
const inUtc = (text: string) => CODE.test(tight(text).replace(/(?:siteToday|tunisDay|latestDay|latestEntryDay)\(/g, '('));
const sqlInUtc = (text: string) => SQL.test(text.replace(/--.*$/gm, '').replace(/\s+as\s+date\b/gi, 'asdate').replace(/\s+(?=[(:),])|(?<=[(:),])\s+/g, ''));

const filesOf = (root: string, kept: (path: string) => boolean) =>
  readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter(kept)
    .map((path) => [path, readFileSync(join(root, path), 'utf8')] as const);

describe('the day it is', () => {
  const api = join(__dirname, '../../../..');

  it('is the site’s (`siteToday`), never read in UTC: the first hour in Tunis is still the day before there', () => {
    const files = filesOf(join(api, 'src'), (path) => path.endsWith('.ts') && !path.endsWith('.spec.ts'));
    expect(files.length).toBeGreaterThan(200);
    expect(files.filter(([, text]) => inUtc(text) || sqlInUtc(text)).map(([path]) => path)).toEqual([]);
  });

  it('is not the database’s either, in a migration', () => {
    const files = filesOf(join(api, 'prisma/migrations'), (path) => path.endsWith('.sql'));
    expect(files.length).toBeGreaterThan(20);
    expect(files.filter(([, text]) => sqlInUtc(text)).map(([path]) => path)).toEqual([]);
  });

  it.each([
    'new Date().toISOString().slice(0, 10)',
    'new Date()\n  .toISOString()\n  .slice(0, 10)',
    "new Date().toISOString().split('T')[0]",
    'new Date().toISOString().substring(0, 10)',
    'new Date(Date.now()).toISOString().slice(0, 10)',
    'new Date(Date.now() + DAY_MS).toISOString().slice(0, 10)',
    '(tracking?.startedOn ?? new Date()).toISOString().slice(0, 10)',
    'now.toISOString().slice(0, 10)',
    'isoDay(new Date())',
    'day(new Date())',
    'const tomorrow = day(new Date(Date.now() + DAY_MS));',
    'dayOf(now)',
  ])('sees the day read in UTC in « %s »', (text) => expect(inUtc(text)).toBe(true));

  it.each(['siteToday(new Date())', 'siteToday(now)', 'tunisDay(now)', 'row.doneOn.toISOString().slice(0, 10)', 'day(row.date)', 'new Date(Date.now() + ttl * 1000).toISOString()'])(
    'lets « %s » through',
    (text) => expect(inUtc(text)).toBe(false),
  );

  it.each(['"day" date DEFAULT CURRENT_DATE', 'WHERE d < now()::date', 'now() :: date', 'CURRENT_TIMESTAMP::date', 'CAST(now() AS date)', "date_trunc('day', now())", 'date(now())'])(
    'sees the database’s day in « %s »',
    (text) => expect(sqlInUtc(text)).toBe(true),
  );

  it.each(["(now() AT TIME ZONE 'Africa/Tunis')::date", '"at" timestamptz DEFAULT now()', '-- never CURRENT_DATE here'])('lets « %s » through', (text) =>
    expect(sqlInUtc(text)).toBe(false),
  );
});
