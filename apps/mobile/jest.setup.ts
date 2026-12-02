// Worklets' and Reanimated's own Jest mocks (no native worklet runtime in Node).
jest.mock('react-native-worklets', () => require('react-native-worklets/src/mock'));
jest.mock('react-native-reanimated', () => require('react-native-reanimated/mock'));
jest.mock('@react-native-community/netinfo', () => require('@react-native-community/netinfo/jest/netinfo-mock.js'));
jest.mock('react-native-webview', () => {
  const { View } = require('react-native');
  return { WebView: View, default: View };
});
// The OS notification module is replaced by MemoryNotifier in tests; this keeps its import quiet.
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(async () => ({ granted: true, status: 'granted' })),
  requestPermissionsAsync: jest.fn(async () => ({ granted: true, status: 'granted' })),
  getAllScheduledNotificationsAsync: jest.fn(async () => []),
  cancelScheduledNotificationAsync: jest.fn(async () => undefined),
  scheduleNotificationAsync: jest.fn(async () => 'id'),
  setNotificationChannelAsync: jest.fn(async () => null),
  setNotificationHandler: jest.fn(),
  AndroidImportance: { DEFAULT: 3 },
  SchedulableTriggerInputTypes: { DATE: 'date' },
}));
// expo-audio and expo-screen-orientation have no native module in Node: silent stand-ins here
// (test/lesson-media.ui.test.tsx mocks them again to check the calls).
jest.mock('expo-audio', () => ({
  createAudioPlayer: jest.fn(() => ({ replace: jest.fn(), play: jest.fn(), pause: jest.fn(), seekTo: jest.fn(async () => undefined), addListener: jest.fn(() => ({ remove: jest.fn() })) })),
  setAudioModeAsync: jest.fn(async () => undefined),
}));
jest.mock('expo-screen-orientation', () => ({ lockAsync: jest.fn(async () => undefined), OrientationLock: { DEFAULT: 0, PORTRAIT_UP: 3 } }));
