import { ageBandFrom } from '../src/services/onboarding';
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

test('a known birth year sets the age band before the class does', () => {
  const now = Date.UTC(2026, 5, 1);
  expect(ageBandFrom({ schoolClass: 6, birthYear: 1990 }, now)).toBe('18p');
  expect(ageBandFrom({ schoolClass: 6, birthYear: null }, now)).toBe('10_12');
  expect(ageBandFrom({ schoolClass: 3, birthYear: 'declined' }, now)).toBe('u10');
  expect(ageBandFrom({ schoolClass: null, birthYear: 'declined' }, now)).toBe('13_17');
  expect(ageBandFrom({ schoolClass: null, birthYear: null }, now)).toBeNull();
});
