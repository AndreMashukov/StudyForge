import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Own folder: parallel CI test runs from the repo root must not share coverage/.tmp.
    coverage: { reportsDirectory: 'coverage/functions' },
    include: ['functions/src/**/*.spec.ts', 'functions/ai/src/**/*.spec.ts', 'functions/support/src/**/*.spec.ts'],
  },
  resolve: {
    dedupe: ['firebase-admin'],
    alias: [
      {
        find: '@study-forge/provider-pricing',
        replacement: path.resolve(__dirname, 'libs/provider-pricing/src/index.ts'),
      },
      {
        find: '@study-forge/backend-billing',
        replacement: path.resolve(__dirname, 'libs/backend/billing/src'),
      },
      {
        find: '@study-forge/backend-evaluations',
        replacement: path.resolve(__dirname, 'libs/backend/evaluations/src'),
      },
      {
        find: '@study-forge/backend-core',
        replacement: path.resolve(__dirname, 'libs/backend/core/src'),
      },
      {
        find: /^@shared-types\/(.+)$/,
        replacement: path.resolve(__dirname, 'libs/shared-types/src/$1'),
      },
      {
        find: '@shared-types',
        replacement: path.resolve(__dirname, 'libs/shared-types/src/index.ts'),
      },
    ],
  },
});
