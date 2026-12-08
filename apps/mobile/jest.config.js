/**
 * Tests for the mobile app: the models, and the screens rendered for real.
 *
 * `jest-expo` renders React Native components in Node — what Vitest cannot do,
 * and why the first version of this app only tested its pure functions.
 *
 * **pnpm.** Packages sit under `node_modules/.pnpm/<name>@<version>/…`, so the
 * usual « do not transform node_modules except React Native » pattern has to
 * allow that extra `.pnpm/` segment, or every React Native file is fed to Node
 * untransformed and fails on its first `import`.
 */
module.exports = {
  preset: 'jest-expo',
  moduleNameMapper: { '^@/(.*)$': '<rootDir>/src/$1' },
  setupFiles: ['<rootDir>/jest.setup.js'],
  // 30 s, not Jest's 5: the first screen rendered in a file pays for loading
  // React Native, and on the CI runner — sharing two cores with every other
  // package's tests — that alone went past 5 s (« Exceeded timeout », PR #71).
  testTimeout: 30_000,
  // In CI, each failure also becomes an annotation on the pull request: the
  // failing test and its message are readable without downloading the log.
  reporters: process.env.GITHUB_ACTIONS ? ['default', 'github-actions'] : ['default'],
  testMatch: ['<rootDir>/src/**/*.spec.{ts,tsx}'],
  transformIgnorePatterns: [
    'node_modules/(?!(?:\\.pnpm/[^/]+/node_modules/)?((jest-)?react-native|@react-native(-community)?|expo(nent)?|@expo(nent)?/.*|expo-router|react-navigation|@react-navigation/.*|react-native-svg|lucide-react-native))',
  ],
  collectCoverageFrom: [
    'src/**/*.{ts,tsx}',
    // Expo Router routes: composition, exercised by running the app.
    '!src/app/**',
    '!src/**/*.spec.{ts,tsx}',
    // Test scaffolding, not product code.
    '!src/test/**',
  ],
  // The ratchet (`docs/14` §2.3). 29 → 96 % once the screens were rendered in
  // tests; above 80 % the ratchet stops rising, so it holds at the ceiling, as
  // on the web. Never lowered to make a build pass.
  coverageThreshold: {
    global: { statements: 80, branches: 80, functions: 80, lines: 80 },
  },
};
