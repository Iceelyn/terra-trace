import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Test files share one Postgres database; run them one at a time.
    fileParallelism: false,
    hookTimeout: 60000,
    testTimeout: 30000,
  },
});
