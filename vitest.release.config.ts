import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      'scripts/release/**/*.spec.ts',
      'scripts/migrations/__tests__/**/*.spec.ts',
    ],
  },
});
