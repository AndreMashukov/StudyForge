import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['libs/provider-pricing/src/**/*.spec.ts'],
    coverage: { reportsDirectory: 'coverage/provider-pricing' },
  },
});
