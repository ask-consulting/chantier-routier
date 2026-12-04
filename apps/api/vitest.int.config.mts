import { configDefaults, defineConfig } from 'vitest/config';
import base from './vitest.config.mts';

/**
 * Integration tests: the real repositories against a real, throwaway Postgres
 * (the CI's `integration` job). Never the developer's database: the setup file
 * refuses to start unless told the database may be thrown away.
 *
 * Its own `test` block, not merged with the unit suite's: merging concatenates
 * lists, and the unit suite *excludes* these files — merged, this config ran
 * the unit tests and none of its own. Only the aliases and decorators are
 * shared.
 *
 * One file at a time — they share one database — and no coverage ratchet: what
 * they cover is the unit suite's to count.
 */
export default defineConfig({
  resolve: base.resolve,
  oxc: base.oxc,
  test: {
    include: ['test/integration/**/*.int.spec.ts'],
    // Finding nothing is a failure, not a pass: a green run that ran nothing
    // is the worst kind (it happened once — see the CI step that counts).
    passWithNoTests: false,
    exclude: [...configDefaults.exclude],
    setupFiles: ['test/integration/guard.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
