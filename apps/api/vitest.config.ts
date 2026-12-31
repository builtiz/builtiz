import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { DurationSequencer } from './vitest.shard.ts';

const fromRoot = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  resolve: {
    // Tests run against package sources, so no build step is needed first.
    alias: {
      '@builtiz/analytics/testing': fromRoot('../../packages/analytics/src/testing.ts'),
      '@builtiz/analytics': fromRoot('../../packages/analytics/src/index.ts'),
      '@builtiz/connectors/telegram-chat': fromRoot('../../packages/connectors/src/telegram/chat.ts'),
      '@builtiz/connectors/testing/bluesky': fromRoot('../../packages/connectors/src/testing/bluesky-stand-in.ts'),
      '@builtiz/connectors/testing': fromRoot('../../packages/connectors/src/testing/index.ts'),
      '@builtiz/connectors/rules': fromRoot('../../packages/connectors/src/rules.ts'),
      '@builtiz/connectors': fromRoot('../../packages/connectors/src/index.ts'),
      '@builtiz/contracts': fromRoot('../../packages/contracts/src/index.ts'),
      '@builtiz/db': fromRoot('../../packages/db/src/index.ts'),
      '@builtiz/queue': fromRoot('../../packages/queue/src/index.ts'),
    },
  },
  test: {
    include: ['test/**/*.test.ts'],
    // Every test file shares one database, so files run one at a time.
    fileParallelism: false,
    // CI's parts (--shard) split the files by their measured times (vitest.shard.ts).
    sequence: { sequencer: DurationSequencer },
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
