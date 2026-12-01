import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

/**
 * Tests for what can be tested without a phone: the models and the formatting.
 *
 * Screens are React Native components; rendering them needs a native test
 * renderer (`jest-expo`), which is not set up yet. Until it is, the coverage
 * counts every file under `src/` except the routes — so the number is honest
 * about the screens nobody tests, and the ratchet starts from the real figure.
 */
export default defineConfig({
  resolve: {
    alias: { '@': resolve(import.meta.dirname, 'src') },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.spec.ts'],
    coverage: {
      provider: 'v8',
      all: true,
      include: ['src/**/*.{ts,tsx}'],
      // Expo Router routes: composition, exercised by running the app.
      exclude: ['src/app/**'],
      // The ratchet (`docs/14` §2.3): today's measurement, rounded down. Low,
      // because the screens have no renderer yet — the first thing to raise.
      thresholds: { statements: 29, branches: 17, functions: 26, lines: 28 },
    },
  },
});
