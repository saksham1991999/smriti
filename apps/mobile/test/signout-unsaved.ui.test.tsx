/**
 * AUTH-12 sign-out with a lesson not yet saved: the account stays until the learner signs out anyway.
 */
import { fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import path from 'node:path';

import { provideAppForTests } from '../src/services/device';
import { onboardAdult } from './features.helpers';
import { createTestApp, type TestRig } from './harness';

jest.setTimeout(120_000);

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

/** Sign-out is offered only to a signed-in account (settings.tsx). */
async function signedInAdult() {
  await onboardAdult(rig);
  expect((await rig.app.continueWithGoogle({ email: 'meera@example.com', name: 'Meera Iyer' })).status).toBe('linked');
}

test('sign-out holds while a lesson is unsaved, and signs out when the learner insists', async () => {
  await signedInAdult();
  // The sync API is down, so the lesson stays in the outbox.
  rig.fake.failSyncWith = 503;
  await rig.app.record('lesson_completed', { topic_id: 'fx.chapter-a.topic-a', mode: 'deep_dive', cards_seen: 6, correct: 4, total: 5, ms_total: 6 * 60_000, xp: 20 });
  await renderRouter(appDir, { initialUrl: '/settings' });
  const signOut = jest.spyOn(rig.app, 'signOut').mockResolvedValue(undefined);

  fireEvent.press(await screen.findByTestId('set-sign-out', {}, { timeout: 10_000 }));
  fireEvent.press(within(await screen.findByTestId('AUTH-12', {}, { timeout: 10_000 })).getByText('Sign out'));

  // The flush retries with backoff before the dialog opens.
  const held = await screen.findByTestId('AUTH-12-unsynced', {}, { timeout: 60_000 });
  expect(within(held).getByText('Stay signed in')).toBeTruthy();
  expect(signOut).not.toHaveBeenCalled();
  expect((await rig.app.unsynced()).lessons).toBe(1);

  fireEvent.press(within(held).getByText('Sign out anyway'));
  await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1), { timeout: 10_000 });
});
