import { deleteApp, getApp, getApps } from 'firebase-admin/app';
import { expect, it } from 'vitest';

it('initializes the default Firebase Admin app when the support codebase loads on its own', async () => {
  expect(getApps()).toHaveLength(0);
  await import('./index');
  const app = getApp();
  try {
    expect(app.name).toBe('[DEFAULT]');
  } finally {
    await deleteApp(app);
  }
});
