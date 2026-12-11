import { router } from 'expo-router';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import path from 'node:path';
import { setImmediate as realSetImmediate } from 'node:timers';

import { FakeApiServer } from '../src/dev/fake-api/server';
import { provideAppForTests } from '../src/services/device';
import { onboardAdult } from './features.helpers';
import { createTestApp, type TestRig } from './harness';

jest.setTimeout(90_000);

const appDir = path.join(__dirname, '..', 'app');
const FRIENDS = { 'feature.friends': true };
let rig: TestRig;

beforeEach(() => {
  rig = createTestApp({ variant: 'all' });
  provideAppForTests(rig.app);
});
afterEach(() => {
  rig.app.stop();
  provideAppForTests(null);
  jest.restoreAllMocks();
});

test('a random match that answers after the player left the setup does not open the duel', async () => {
  await onboardAdult(rig, FRIENDS);
  expect((await rig.app.continueWithGoogle({ email: 'duel.leave@example.com', name: 'Duel' })).status).toBe('linked');
  const replace = jest.spyOn(router, 'replace').mockImplementation(() => undefined);
  await renderRouter(appDir, { initialUrl: '/social/duel' });
  await screen.findByTestId('SOC-15', {}, { timeout: 10_000 });
  await fireEvent.press(await screen.findByText('Random opponent'));
  await fireEvent.press(screen.getByTestId('soc15-start'));
  await screen.findByTestId('soc16-finding');

  // The next poll is held, then answers "matched" after the player has cancelled.
  let polled = false;
  let answered = false;
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  const handle = FakeApiServer.prototype.handle;
  jest.spyOn(rig.fake, 'handle').mockImplementation(async (url, init) => {
    if (init.method !== 'GET' || new URL(url).pathname !== '/v1/duels/random') return handle.call(rig.fake, url, init);
    polled = true;
    await held;
    answered = true;
    const body = { state: 'matched', duel: { id: 'duel-late' }, timed_out: false };
    return { status: 200, ok: true, json: async () => body, text: async () => JSON.stringify(body), headers: { get: () => 'application/json' } };
  });
  await waitFor(() => expect(polled).toBe(true), { timeout: 5_000 });

  await fireEvent.press(screen.getByTestId('soc16-cancel'));
  await screen.findByTestId('SOC-15');
  release();
  await waitFor(() => expect(answered).toBe(true));
  await act(async () => { await new Promise((resolve) => realSetImmediate(resolve)); });
  expect(replace).not.toHaveBeenCalledWith(expect.stringContaining('duel-late'));
});
