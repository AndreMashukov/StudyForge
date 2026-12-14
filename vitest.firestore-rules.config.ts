import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@study-forge/backend-core': resolve(__dirname, 'libs/backend/core/src'),
    },
  },
  test: {
    environment: 'node',
    include: ['tests/firestore-rules.test.ts'],
    testTimeout: 30000,
    hookTimeout: 60000,
  },
});
