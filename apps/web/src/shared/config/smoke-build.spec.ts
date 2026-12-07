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
