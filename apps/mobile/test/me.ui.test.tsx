/**
 * ME-01 on the dev fake API: the Pro card opens the paywall for a free student, opens the store
 * page for a store plan, and has no action for Pro that the store does not manage.
 */
import { fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { router } from 'expo-router';
import path from 'node:path';
import { Linking } from 'react-native';

import { provideAppForTests } from '../src/services/device';
import { onboardAdult } from './features.helpers';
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

const me = () => [...rig.fake.users.values()].find((u) => u.id === rig.app.store.getState().session.userId)!;

test('the Pro card opens the paywall for a free student', async () => {
  await onboardAdult(rig);
  const push = jest.spyOn(router, 'push');
  await renderRouter(appDir, { initialUrl: '/me' });
  await screen.findByTestId('ME-01', {}, { timeout: 10_000 });
  fireEvent.press(screen.getByTestId('pro-card'));
  expect(push).toHaveBeenCalledWith({ pathname: '/paywall', params: { from: 'me_card' } });
  push.mockRestore();
});

test('the Pro card opens the store page for a store plan', async () => {
  await onboardAdult(rig);
  me().entitlement = { plan: 'pro', pro_until: null, status: 'active', managed_in: 'app_store' };
  await rig.app.syncNow();
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  await renderRouter(appDir, { initialUrl: '/me' });
  await screen.findByTestId('ME-01', {}, { timeout: 10_000 });
  fireEvent.press(screen.getByTestId('pro-card'));
  expect(open).toHaveBeenCalledWith(rig.app.billing.manageUrl());
  open.mockRestore();
});

test('a Pro student whose plan the store does not manage gets no action from the Pro card', async () => {
  await onboardAdult(rig);
  me().entitlement = { plan: 'pro', pro_until: null, status: 'active' };
  await rig.app.syncNow();
  const push = jest.spyOn(router, 'push');
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  await renderRouter(appDir, { initialUrl: '/me' });
  await screen.findByTestId('ME-01', {}, { timeout: 10_000 });
  fireEvent.press(screen.getByTestId('pro-card'));
  expect(push).not.toHaveBeenCalledWith(expect.objectContaining({ pathname: '/paywall' }));
  expect(open).not.toHaveBeenCalled();
  push.mockRestore();
  open.mockRestore();
});
