import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    // Points the app at a SEPARATE test database before anything loads
    setupFiles: ["tests/setup.ts"],
    // Test files share one test database, so run them one after another
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
