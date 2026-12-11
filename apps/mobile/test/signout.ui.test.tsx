/**
 * AUTH-12 sign-out with nothing unsaved: the account is signed out at once.
 */
import { fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import path from 'node:path';

import { provideAppForTests } from '../src/services/device';
import { onboardAdult } from './features.helpers';
import { createTestApp, type TestRig } from './harness';

jest.setTimeout(90_000);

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

test('sign-out with nothing unsaved signs out at once', async () => {
  await signedInAdult();
  await renderRouter(appDir, { initialUrl: '/settings' });
  const signOut = jest.spyOn(rig.app, 'signOut').mockResolvedValue(undefined);

  fireEvent.press(await screen.findByTestId('set-sign-out', {}, { timeout: 10_000 }));
  fireEvent.press(within(await screen.findByTestId('AUTH-12', {}, { timeout: 10_000 })).getByText('Sign out'));

  await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1), { timeout: 10_000 });
  expect(screen.queryByTestId('AUTH-12-unsynced')).toBeNull();
});
