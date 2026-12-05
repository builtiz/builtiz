import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const fromRoot = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  resolve: {
    // Tests run against package sources, so no build step is needed first.
    alias: {
      '@builtiz/connectors': fromRoot('../connectors/src/index.ts'),
      '@builtiz/contracts': fromRoot('../contracts/src/index.ts'),
      '@builtiz/db': fromRoot('../db/src/index.ts'),
    },
  },
  test: { include: ['test/**/*.test.ts'] },
});
