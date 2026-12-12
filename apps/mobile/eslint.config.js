// The Expo rules (React, hooks, React Native), flat config.
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');
const images = require('./eslint-images');

module.exports = defineConfig([
  expoConfig,
  {
    rules: {
      // Off: TypeScript already proves every import resolves (`pnpm typecheck`).
      // This rule follows `@chantia/shared` to its `dist/`, which CI only builds
      // *after* linting — so it failed in CI and passed on any machine that had
      // built once. Two checks for one fact, and the weaker one was flaky.
      'import/no-unresolved': 'off',
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['**/*.spec.{ts,tsx}', 'src/test/**', ...images.ways],
    rules: images.rules,
  },
  {
    ignores: ['dist/*', '.expo/*', 'coverage/*'],
  },
]);
