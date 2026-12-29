import path from 'path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: [
      {
        find: '@study-forge/provider-pricing',
        replacement: path.resolve(__dirname, 'libs/provider-pricing/src/index.ts'),
      },
      {
        find: /^@shared-types\/(.+)$/,
        replacement: path.resolve(__dirname, 'libs/shared-types/src/$1'),
      },
      {
        find: '@shared-types',
        replacement: path.resolve(__dirname, 'libs/shared-types/src/index.ts'),
      },
      {
        find: /^@admin\/(.+)$/,
        replacement: path.resolve(__dirname, 'admin/src/$1'),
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
        find: '@study-forge/backend-directories',
        replacement: path.resolve(__dirname, 'libs/backend/directories/src'),
      },
      {
        find: '@study-forge/backend-documents',
        replacement: path.resolve(__dirname, 'libs/backend/documents/src'),
      },
      {
        find: '@study-forge/backend-generation',
        replacement: path.resolve(__dirname, 'libs/backend/generation/src'),
      },
      {
        find: '@study-forge/backend-artifacts',
        replacement: path.resolve(__dirname, 'libs/backend/artifacts/src'),
      },
      {
        find: '@study-forge/backend-agent',
        replacement: path.resolve(__dirname, 'libs/backend/agent/src'),
      },
      {
        find: '@study-forge/backend-llm',
        replacement: path.resolve(__dirname, 'libs/backend/llm/src'),
      },
      {
        find: '@google/adk',
        replacement: path.resolve(__dirname, 'functions/node_modules/@google/adk'),
      },
      {
        find: '@google/genai',
        replacement: path.resolve(__dirname, 'functions/node_modules/@google/genai'),
      },
    ],
  },
  test: {
    // Default for standalone runs. Nx test targets override this with separate
    // report directories so their parallel coverage collection cannot collide.
    coverage: {
      reportsDirectory: process.env.VITEST_BACKEND_COVERAGE_DIRECTORY ?? 'coverage/backend',
    },
    environment: 'node',
    include: [
      'libs/backend/**/*.spec.ts',
      'libs/shared-types/**/*.spec.ts',
      'libs/provider-pricing/**/*.spec.ts',
      'libs/client-data/**/*.spec.ts',
      'admin/src/**/*.spec.ts',
    ],
  },
});
