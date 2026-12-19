import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/unit/**/*.test.ts", "tests/integration/**/*.test.ts"],
    environment: "node",
    // Preserve Vitest 5 mock-history isolation after returning to the Node 20-compatible Vitest 4 line.
    clearMocks: true,
    testTimeout: 180_000,
    // #685: testTimeout bounds a single test body, but beforeAll/beforeEach/
    // afterEach/afterAll hooks and worker teardown had no explicit bound and
    // could stall a worker thread in CI before the test timeout ever applied.
    // Both are set above Vitest's 10 s default and below testTimeout so a
    // hanging hook fails with a clear lifecycle error instead of stalling the
    // run, while ordinary suite setup and cleanup still have room to finish.
    hookTimeout: 30_000,
    teardownTimeout: 30_000,
    coverage: {
      provider: "v8",
      // Measure the shipped source, not the committed dist/ bundle or the
      // test suite itself.
      include: ["src/**/*"],
      reportsDirectory: "coverage",
      reporter: ["text", "html", "lcov"],
      // Baseline measured on 2026-12-19 (statements 94.83, branches 89.20,
      // functions 98.00, lines 94.95). Thresholds sit ~2 points below the
      // measured baseline to catch regressions while allowing normal variance.
      thresholds: {
        statements: 92,
        branches: 87,
        functions: 96,
        lines: 92,
      },
    },
  },
});
