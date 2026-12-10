import { deviceLimits } from '../src/features/parent/limits';
import { createTestApp } from './harness';

test('AUTH-25: a refresh that began before reset() writes no limits', async () => {
  const { app } = createTestApp();
  await app.boot();
  await app.ensureSession();
  const limits = deviceLimits(app);
  const pending = limits.refresh();
  await limits.reset();
  await pending;
  expect(limits.store.getState().limits).toBeNull();
  expect(await app.deps.stores.kv.get('parent.limits.v1')).toBeNull();
  app.stop();
});

test('overlapping minute updates are all counted', async () => {
  const { app } = createTestApp();
  await app.boot();
  const limits = deviceLimits(app);
  await Promise.all([limits.addMinutes(1), limits.addMinutes(1), limits.addMinutes(1)]);
  expect(limits.use().usedMinutes).toBe(3);
  app.stop();
});
