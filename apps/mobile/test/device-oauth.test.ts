jest.mock('expo-web-browser', () => ({
  openAuthSessionAsync: jest.fn(async () => ({ type: 'success', url: 'smriti-all://auth/callback?code=test' })),
}));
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
  SmritiApp: jest.fn((mockDeps: unknown) => ({ deps: mockDeps, flags: { get: () => 1 }, boot: async () => undefined, examProfileId: () => null })),
}));

import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';

import { getDeviceApp } from '../src/services/device';

test('wires the native OAuth browser into the app service', async () => {
  expect(Platform.OS).not.toBe('web');
  const app = await getDeviceApp();
  expect(app.deps.oauthBrowser).toBeDefined();
  const callback = await app.deps.oauthBrowser!.open('https://auth.example.test', 'smriti-all://auth/callback');
  expect(callback).toBe('smriti-all://auth/callback?code=test');
  expect(WebBrowser.openAuthSessionAsync).toHaveBeenCalledWith(
    'https://auth.example.test', 'smriti-all://auth/callback', { preferEphemeralSession: true },
  );
});
