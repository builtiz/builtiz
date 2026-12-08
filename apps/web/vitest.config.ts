import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// The web app's tests cover its plain modules (lib/), where the rules that protect a person's text live.
export default defineConfig({
  resolve: {
    alias: {
      '@builtiz/contracts': fileURLToPath(new URL('../../packages/contracts/src/index.ts', import.meta.url)),
      // Only the rules: the package's root pulls in code that runs on a server.
      '@builtiz/connectors/rules': fileURLToPath(new URL('../../packages/connectors/src/rules.ts', import.meta.url)),
      // Telegram's chat reader, shared with the API's connector: plain code with no server imports.
      '@builtiz/connectors/telegram-chat': fileURLToPath(new URL('../../packages/connectors/src/telegram/chat.ts', import.meta.url)),
      // As in tsconfig: components import the class merger as `@/lib/utils`.
      '@/': fileURLToPath(new URL('./', import.meta.url)),
    },
  },
  test: {
    include: ['lib/**/*.test.ts'],
  },
});
