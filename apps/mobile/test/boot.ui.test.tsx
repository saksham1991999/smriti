/**
 * The root layout when the device app cannot start: after two tries it shows a retry screen, and
 * retry starts the app again.
 */
import { fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import path from 'node:path';

import * as device from '../src/services/device';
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
  jest.restoreAllMocks();
  rig.app.stop();
  provideAppForTests(null);
});

test('a device app that cannot start shows a retry screen, and retry starts it again', async () => {
  const get = jest.spyOn(device, 'getDeviceApp').mockRejectedValue(new Error('storage busy'));
  await renderRouter(appDir, { initialUrl: '/' });
  await screen.findByTestId('boot-retry', {}, { timeout: 10_000 });
  expect(get).toHaveBeenCalledTimes(2);

  get.mockRestore();
  fireEvent.press(screen.getByTestId('boot-retry'));
  await screen.findByTestId('mobile-shell', {}, { timeout: 10_000 });
});
