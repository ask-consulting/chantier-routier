import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('the day it is', () => {
  it('is the site’s (`siteToday`), never read in UTC: the first hour in Tunis is still the day before there', () => {
    const src = join(__dirname, '../../..');
    const files = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((path) => path.endsWith('.ts') && !path.endsWith('.spec.ts'))
      .map((path) => [path, readFileSync(join(src, path), 'utf8')] as const);
    expect(files.length).toBeGreaterThan(200);
    const IN_UTC = /new Date\(\)\.toISOString\(\)\.(?:slice|substring|split)|\bnow\.toISOString\(\)\.slice|isoDay\((?:new Date\(\)|now)\)/;
    expect(files.filter(([, text]) => IN_UTC.test(text)).map(([path]) => path)).toEqual([]);
  });
});
