jest.mock('expo-notifications', () => ({
  DEFAULT_ACTION_IDENTIFIER: 'expo.modules.notifications.actions.DEFAULT',
  addNotificationResponseReceivedListener: jest.fn(),
  getLastNotificationResponse: jest.fn(() => null),
  clearLastNotificationResponse: jest.fn(),
}));
jest.mock('expo-web-browser', () => ({ openAuthSessionAsync: jest.fn() }));
jest.mock('../src/platform/profileDb', () => ({ openProfileStores: jest.fn(async () => ({ storage: {}, kv: {}, secure: {}, kind: 'memory' })) }));
jest.mock('../src/platform/deviceId', () => ({ installDeviceId: jest.fn(async () => 'device-id') }));
jest.mock('../src/platform/bundleFiles', () => ({ deviceBundleFiles: jest.fn(() => ({})) }));
jest.mock('../src/platform/simFiles', () => ({ deviceSimFiles: jest.fn(() => null) }));
jest.mock('../src/platform/network', () => ({
  NetInfoNetwork: class { start() {} isOnline() { return true; } },
  onForeground: jest.fn(),
}));
jest.mock('../src/content/downloads', () => ({
  ContentDownloads: class { setLimitBytes() {} async hydrate() {} },
  onExamChange: () => () => undefined,
}));
jest.mock('../src/services/app', () => ({
  SmritiApp: jest.fn((mockDeps: unknown) => ({ deps: mockDeps, flags: { get: () => 1 }, boot: () => mockBoot(), examProfileId: () => null })),
}));

const mockBoot = jest.fn(async () => undefined);

import * as Notifications from 'expo-notifications';

import { getDeviceApp } from '../src/services/device';

test('a retry after a failed boot reuses the notifier, so the launch tap is read once', async () => {
  mockBoot.mockRejectedValueOnce(new Error('boot failed'));
  await expect(getDeviceApp()).rejects.toThrow('boot failed');
  await getDeviceApp();
  expect(Notifications.getLastNotificationResponse).toHaveBeenCalledTimes(1);
  expect(Notifications.addNotificationResponseReceivedListener).toHaveBeenCalledTimes(1);
});
