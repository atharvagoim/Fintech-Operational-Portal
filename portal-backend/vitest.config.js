import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    globals: false,
    // Every test file gets a fresh module registry (see tests/helpers/setupEnv.js
    // for why this matters: it's what gives each test file its own isolated
    // SQLite database file, so tests never see another file's data).
    isolate: true,
    pool: 'forks',
    setupFiles: ['./tests/helpers/setupEnv.js'],
    include: ['tests/**/*.test.js'],
    testTimeout: 20000,
    hookTimeout: 20000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'text-summary', 'html', 'lcov'],
      reportsDirectory: './coverage',
      include: ['src/**/*.js'],
      exclude: ['src/server.js'], // pure bootstrap (http listen + process wiring) - nothing to unit test
      thresholds: {
        lines: 80,
        statements: 80,
        functions: 80,
        branches: 70,
      },
    },
  },
});
