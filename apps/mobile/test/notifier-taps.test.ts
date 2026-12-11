import * as Notifications from 'expo-notifications';

import { ExpoNotifier } from '../src/platform/notifications';

jest.mock('expo-notifications', () => ({
  DEFAULT_ACTION_IDENTIFIER: 'expo.modules.notifications.actions.DEFAULT',
  addNotificationResponseReceivedListener: jest.fn(),
  getLastNotificationResponse: jest.fn(),
  clearLastNotificationResponse: jest.fn(),
}));

/** A tap on a closed app: the response that launched it. */
const launch = {
  actionIdentifier: 'expo.modules.notifications.actions.DEFAULT',
  notification: { date: 1, request: { identifier: 'habit-1', content: { data: { url: '/learn' } } } },
};

beforeEach(() => {
  jest.useFakeTimers();
  jest.mocked(Notifications.getLastNotificationResponse).mockReturnValue(launch as never);
});
afterEach(() => jest.useRealTimers());

test('a cold-start tap goes to the listener subscribed at hand-over, not one that has unsubscribed', () => {
  const notifier = new ExpoNotifier();
  const stale = jest.fn();
  const current = jest.fn();
  notifier.onOpened(stale)(); // the first screen unmounts before the hand-over
  notifier.onOpened(current);
  jest.runOnlyPendingTimers();
  expect(stale).not.toHaveBeenCalled();
  expect(current).toHaveBeenCalledTimes(1);
  expect(current).toHaveBeenCalledWith({ url: '/learn', id: null });
});

test('a cold-start tap with no subscriber waits for the next one', () => {
  const notifier = new ExpoNotifier();
  const first = jest.fn();
  notifier.onOpened(first)();
  jest.runOnlyPendingTimers();
  const next = jest.fn();
  notifier.onOpened(next);
  jest.runOnlyPendingTimers();
  expect(first).not.toHaveBeenCalled();
  expect(next).toHaveBeenCalledTimes(1);
});
