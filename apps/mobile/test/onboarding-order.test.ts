import { createTestApp } from './harness';

test('overlapping onboarding answers both land', async () => {
  const { app } = createTestApp();
  await app.boot();
  await Promise.all([app.chooseLocale('hi'), app.answerGoal(['neet-ug-2026'], null)]);
  await Promise.all([app.nameBuddy('dog', 'Bholu'), app.plantSeed()]);
  const o = app.ui.getState().onboarding;
  expect(o.goals).toEqual(['neet-ug-2026']);
  expect(o.pet?.name).toBe('Bholu');
  expect(o.seedPlanted).toBe(true);
  app.stop();
});
