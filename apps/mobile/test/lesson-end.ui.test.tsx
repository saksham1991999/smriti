/**
 * LES-08, the lesson-complete screen. Each test that navigates has its own file: the expo-router
 * test renderer keeps the last route between renders in one file.
 */
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import path from 'node:path';

import { provideAppForTests } from '../src/services/device';
import { createTestApp, type TestRig } from './harness';

jest.setTimeout(60_000);

const appDir = path.join(__dirname, '..', 'app');
let rig: TestRig;

beforeEach(() => {
  rig = createTestApp({ variant: 'all' });
  provideAppForTests(rig.app);
});

afterEach(() => {
  rig.app.stop();
  provideAppForTests(null);
});

const summary = { xp: 10, accuracy: null, msTotal: 60_000, total: 0, correct: 0 };

test('Continue opens the next bite of the same topic before Home', async () => {
  await rig.app.boot();
  rig.app.ui.setState({ lessonEnd: { topicId: 'fx.chapter-a.topic-a', topicTitle: 'Topic A', mode: 'deep_dive', summary, extra: 'none', streakUp: false, stageUp: false, nextBiteTitle: 'Bite two', nextBiteId: 'bite-2' } as never });
  const r = renderRouter(appDir, { initialUrl: '/lesson-end' });
  await waitFor(() => expect(screen.getByTestId('lesson-end-continue')).toBeTruthy());
  fireEvent.press(screen.getByTestId('lesson-end-continue'));
  await waitFor(() => expect(r.getPathname()).toBe('/lesson/fx.chapter-a.topic-a'));
  expect(r.getSearchParams()).toMatchObject({ bite: 'bite-2', mode: 'deep_dive' });
});
