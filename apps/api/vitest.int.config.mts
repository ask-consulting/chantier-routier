import { configDefaults, defineConfig, mergeConfig } from 'vitest/config';
import base from './vitest.config.mts';

/**
 * Integration tests: the real repositories against a real, throwaway Postgres
 * (the CI's `integration` job). Never the developer's database: the setup file
 * refuses to start unless told the database may be thrown away.
 *
 * One file at a time — they share one database — and no coverage ratchet: what
 * they cover is the unit suite's to count.
 */
export default mergeConfig(
  base,
  defineConfig({
    test: {
      include: ['test/integration/**/*.int.spec.ts'],
      exclude: [...configDefaults.exclude],
      setupFiles: ['test/integration/guard.ts'],
      fileParallelism: false,
      testTimeout: 30_000,
      hookTimeout: 30_000,
      coverage: { enabled: false },
    },
  }),
);
