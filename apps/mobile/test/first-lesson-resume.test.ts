import { clearFirstLessonProgress, firstLessonResumeIndex, prepareLesson, saveFirstLessonProgress } from '../src/services/lessons';
import { createTestApp } from './harness';

test('the first lesson reopens at the saved card, starts over when the lesson changed, and forgets it on completion', async () => {
  const { app } = createTestApp({ variant: 'all' });
  await app.boot();
  const prepared = prepareLesson(app, { topicId: 'fx.chapter-a.topic-a', mode: 'onboarding' })!;
  expect(await firstLessonResumeIndex(app, prepared)).toBe(0);
  await saveFirstLessonProgress(app, prepared, 2);
  expect(await firstLessonResumeIndex(app, prepared)).toBe(2);
  const edited = { ...prepared, plan: { ...prepared.plan, bundleVersion: 'a-newer-bundle' } };
  expect(await firstLessonResumeIndex(app, edited)).toBe(0);
  await clearFirstLessonProgress(app);
  expect(await firstLessonResumeIndex(app, prepared)).toBe(0);
  app.stop();
});
