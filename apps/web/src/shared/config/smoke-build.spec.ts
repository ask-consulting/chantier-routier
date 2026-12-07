import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALL_READY } from './readiness';
import { isSmokeBuild, READINESS_REQUEST, toSmokeReadiness } from './smoke-build';

describe('the smoke build', () => {
  it('is asked for by its variable alone — and never on Vercel, whatever is set', () => {
    expect(isSmokeBuild({})).toBe(false);
    expect(isSmokeBuild({ CHANTIA_SMOKE_BUILD: 'true' })).toBe(false);
    expect(isSmokeBuild({ CHANTIA_SMOKE_BUILD: '1' })).toBe(true);
    expect(isSmokeBuild({ CHANTIA_SMOKE_BUILD: '1', VERCEL: '1' })).toBe(false);
  });

  it('leaves every switch as it is in a normal build: the module read is the closed one', () => {
    expect(ALL_READY).toBe(false);
  });

  it('swaps only the readiness module, by its alias or its path', () => {
    for (const request of ['@/shared/config/readiness', '../../shared/config/readiness', './readiness']) {
      expect(READINESS_REQUEST.test(request)).toBe(true);
      const resource = { request };
      toSmokeReadiness(resource);
      expect(resource.request).toBe(`${request}.smoke`);
    }
    for (const request of ['@/shared/config/readiness.smoke', '@/shared/config/smoke-build', 'readiness-labels', '@/features/x/readiness']) {
      expect(READINESS_REQUEST.test(request)).toBe(false);
    }
  });
});

/** Every source file of the web, specs aside. */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return sources(path);
    }
    return /\.tsx?$/.test(name) && !/\.spec\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('a switch still closed', () => {
  const SRC = join(__dirname, '../..');

  it('reads ALL_READY, so that the smoke build opens it', () => {
    // `const X_READY = false as boolean;`, exported or not, would stay closed in the smoke build, untested.
    const closed = sources(SRC).flatMap((path) =>
      [...readFileSync(path, 'utf8').matchAll(/(?:export )?const (\w+_READY)\b[^=]*=\s*([^;]+);/g)]
        .filter(([, name, value]) => name !== 'ALL_READY' && !/^true\b/.test(value.trim()) && !/^ALL_READY \|\|/.test(value.trim()))
        .map(([, name]) => `${relative(SRC, path)}: ${name}`),
    );
    expect(closed).toEqual([]);
  });
});
