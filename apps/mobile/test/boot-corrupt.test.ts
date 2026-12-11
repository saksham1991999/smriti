import { createTestApp } from './harness';

test('boot survives corrupt prefs and upsell rows', async () => {
  const { app } = createTestApp();
  await app.deps.stores.kv.set('prefs.v1', '{not json');
  await app.deps.stores.kv.set('upsell.today.v1', '{');
  await expect(app.boot()).resolves.toBeUndefined();
  expect(app.ui.getState().ready).toBe(true);
  app.stop();
});
