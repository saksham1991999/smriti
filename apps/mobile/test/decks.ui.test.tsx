import { renderRouter, screen } from 'expo-router/testing-library';
import path from 'node:path';

import { provideAppForTests } from '../src/services/device';
import { onboardAdult } from './features.helpers';
import { createTestApp, type TestRig } from './harness';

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

test('deck screen gives an actionable empty state when no cards exist', async () => {
  await onboardAdult(rig);
  rig.network.set(false);
  await renderRouter(appDir, { initialUrl: '/decks' });
  await screen.findByTestId('MEM-07', {}, { timeout: 10_000 });
  expect(screen.getByTestId('decks-offline')).toBeTruthy();
  expect(await screen.findByText('No decks of your own yet. Make one for anything you want to remember.', {}, { timeout: 10_000 })).toBeTruthy();
});
