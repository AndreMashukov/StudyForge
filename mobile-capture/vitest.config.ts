import path from 'path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@shared-types': path.resolve(
        __dirname,
        '../libs/shared-types/src/index.ts',
      ),
    },
  },
  test: {
    // Own folder: parallel CI test runs from the repo root must not share coverage/.tmp.
    coverage: { reportsDirectory: 'coverage/mobile-capture' },
    include: ['mobile-capture/src/**/*.spec.ts'],
  },
});
