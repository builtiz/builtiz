import { defineConfig } from 'vitest/config';

// The web app's tests cover its plain modules (lib/), where the rules that protect a person's text live.
export default defineConfig({
  test: {
    include: ['lib/**/*.test.ts'],
  },
});
