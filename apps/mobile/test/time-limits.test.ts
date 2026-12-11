import { isActivityPath, isExemptPath } from '../src/features/parent/activity';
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

test('only the lesson, paper, challenge and lab player count as activity', () => {
  for (const p of ['/lesson/topic-1', '/attempt/abc', '/challenge', '/lab/x/play']) expect(isActivityPath(p)).toBe(true);
  for (const p of ['/lesson-end', '/mocks', '/mock/abc', '/mock-history', '/labs', '/lab/x', '/learn']) expect(isActivityPath(p)).toBe(false);
  expect(isExemptPath('/times-up')).toBe(true);
});
