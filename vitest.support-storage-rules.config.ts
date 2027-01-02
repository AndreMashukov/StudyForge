import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/support-storage-rules.test.ts'],
    testTimeout: 30000,
    hookTimeout: 60000,
  },
});
