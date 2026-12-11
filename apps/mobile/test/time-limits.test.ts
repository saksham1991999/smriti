jest.mock('expo-router', () => ({ router: { push: jest.fn() }, usePathname: () => '/lesson/x' }));
import { router } from 'expo-router';
import { isActivityPath, isExemptPath } from '../src/features/parent/activity';
import { checkTimeLimitAfterStep } from '../src/features/parent/TimeLimitGuard';
import { experienceFor } from '../src/features/little/experience';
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

test('a finished step opens SET-19 only once the daily limit is used up', async () => {
  const { app } = createTestApp();
  await app.boot();
  const limits = deviceLimits(app);
  limits.store.setState({ limits: { controlled: true, daily_limit_min: 15, allowed_from: null, allowed_to: null } as never });
  await limits.addMinutes(14);
  checkTimeLimitAfterStep(app);
  expect(router.push).not.toHaveBeenCalled();
  await limits.addMinutes(1);
  checkTimeLimitAfterStep(app);
  expect(router.push).toHaveBeenCalledWith({ pathname: '/times-up', params: { reason: 'daily_limit' } });
  app.stop();
});

test('a child under parent controls gets the time limits outside little-learner mode', async () => {
  const { app } = createTestApp();
  await app.boot();
  expect(experienceFor(app).timeLimits).toBe(false);
  deviceLimits(app).store.setState({ limits: { controlled: true, today: '2026-06-01' } as never });
  expect(experienceFor(app).timeLimits).toBe(true);
  app.stop();
});
