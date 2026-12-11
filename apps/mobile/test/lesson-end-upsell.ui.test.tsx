/**
 * LES-08, the lesson-complete screen. This file holds one render: a second render in the same file
 * did not show the screen.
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

test('an eligible learner sees the upsell card inline, and Continue does not open the paywall', async () => {
  await rig.app.boot();
  rig.app.ui.setState({ lessonEnd: { topicId: 'fx.chapter-a.topic-a', topicTitle: 'Topic A', mode: 'deep_dive', summary, extra: 'upsell', streakUp: false, stageUp: false, nextBiteTitle: null, nextBiteId: null } as never });
  const r = renderRouter(appDir, { initialUrl: '/lesson-end' });
  await waitFor(() => expect(screen.getByTestId('lesson-end-continue')).toBeTruthy());
  expect(screen.getByTestId('lesson-end-upsell')).toBeTruthy();
  expect(screen.queryByText(/\{price\}/)).toBeNull();
  fireEvent.press(screen.getByTestId('lesson-end-continue'));
  await waitFor(() => expect(r.getPathname()).not.toBe('/lesson-end'));
  expect(r.getPathname()).not.toBe('/paywall');
});
