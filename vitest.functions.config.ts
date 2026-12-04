import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Own folder: parallel CI test runs from the repo root must not share coverage/.tmp.
    coverage: { reportsDirectory: 'coverage/functions' },
    include: ['functions/src/**/*.spec.ts'],
  },
  resolve: {
    alias: {
      '@shared-types': path.resolve(
        __dirname,
        'libs/shared-types/src/index.ts',
      ),
    },
  },
});
