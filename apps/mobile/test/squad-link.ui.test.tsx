/**
 * The squad invite link (`/squad/{code}`): it opens SOC-13's join step with the code filled in, and
 * joins nothing until the learner confirms.
 */
import { renderRouter, screen } from 'expo-router/testing-library';
import path from 'node:path';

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
});

test('a squad link opens the join step with the code filled in, and does not join', async () => {
  await onboardAdult(rig, FRIENDS);
  expect((await rig.app.continueWithGoogle({ email: 'meera@example.com', name: 'Meera Iyer' })).status).toBe('linked');
  await renderRouter(appDir, { initialUrl: '/squad/ab12cd' });

  const field = await screen.findByTestId('soc13-code', {}, { timeout: 10_000 });
  expect(field.props.value).toBe('ab12cd');
  expect(screen.queryByTestId('soc13-join')).toBeNull();
  expect(screen.getByTestId('soc13-look')).toBeTruthy();
});
