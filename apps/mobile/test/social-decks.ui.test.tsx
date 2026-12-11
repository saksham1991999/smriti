/**
 * SOC-21 shared decks on the dev fake API. The "For {exam}" scope needs the server's deck listing
 * (social.deck_listing); without it the screen offers only "From friends" and makes no exam call.
 */
import { renderRouter, screen } from 'expo-router/testing-library';
import path from 'node:path';

import { provideAppForTests } from '../src/services/device';
import { createTestApp, type TestRig } from './harness';
import { onboardAdult } from './features.helpers';

jest.setTimeout(60_000);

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
});

async function signedInAdult(flags: Record<string, unknown>) {
  await onboardAdult(rig, { ...FRIENDS, ...flags });
  expect((await rig.app.continueWithGoogle({ email: 'meera@example.com', name: 'Meera Iyer' })).status).toBe('linked');
}

test('SOC-21 offers the exam scope only when deck listing is on', async () => {
  await signedInAdult({});
  await renderRouter(appDir, { initialUrl: '/social/decks' });
  await screen.findByTestId('soc21-scope', {}, { timeout: 10_000 });
  expect(screen.getByText('From friends')).toBeTruthy();
  expect(screen.queryByText(/^For /)).toBeNull();
});

test('SOC-21 shows the exam scope when deck listing is on', async () => {
  await signedInAdult({ 'social.deck_listing': true });
  await renderRouter(appDir, { initialUrl: '/social/decks' });
  await screen.findByTestId('soc21-scope', {}, { timeout: 10_000 });
  expect(screen.getByText(/^For /)).toBeTruthy();
});
