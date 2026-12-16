import path from 'path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@shared-types': path.resolve(__dirname, 'libs/shared-types/src/index.ts'),
    },
  },
  test: {
    include: ['libs/client-data/src/**/*.spec.ts'],
    coverage: { reportsDirectory: 'coverage/client-data' },
  },
});
