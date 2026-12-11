import { deviceLimits } from '../src/features/parent/limits';
import { createTestApp } from './harness';

test('overlapping minute updates are all counted', async () => {
  const { app } = createTestApp();
  await app.boot();
  const limits = deviceLimits(app);
  await Promise.all([limits.addMinutes(1), limits.addMinutes(1), limits.addMinutes(1)]);
  expect(limits.use().usedMinutes).toBe(3);
  app.stop();
});
