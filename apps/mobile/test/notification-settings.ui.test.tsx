import { act, fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import path from 'node:path';

import { provideAppForTests } from '../src/services/device';
import { notificationPreferences } from '../src/services/notificationPrefs';
import { createTestApp, type TestRig } from './harness';

const appDir = path.join(__dirname, '..', 'app');
let rig: TestRig;

beforeEach(() => {
  rig = createTestApp();
  provideAppForTests(rig.app);
});
afterEach(() => {
  rig.app.stop();
  provideAppForTests(null);
});

async function onboard(year: number, locale: 'en' | 'hi' = 'en') {
  await rig.app.boot();
  await rig.app.ensureSession();
  await rig.app.chooseLocale(locale);
  await rig.app.answerGoal(['jee-main-2027'], null);
  await rig.app.answerBirthYear(year);
  await rig.app.nameBuddy('cat', 'Miko');
  await rig.app.plantSeed();
  await rig.app.answerReminder('19:00');
  await rig.app.syncNow();
  await notificationPreferences(rig.app).sync();
}

test('settings changes a reminder offline and syncs it after reconnecting', async () => {
  await onboard(1980);
  await renderRouter(appDir, { initialUrl: '/settings' });
  await fireEvent.press(await screen.findByTestId('set-notifications'));
  await screen.findByTestId('SET-03');
  await act(() => rig.network.set(false));
  await fireEvent.press(screen.getByTestId('notify-time'));
  await screen.findByTestId('SET-04');
  await fireEvent.press(screen.getByText('After school 5 PM'));
  await fireEvent.press(screen.getByTestId('notify-time-save'));
  await screen.findByTestId('notify-pending');
  expect(notificationPreferences(rig.app).state.getState().prefs?.daily_reminder_at).toBe('17:00');
  expect(rig.notifier.scheduled.some((n) => n.fireAt.includes('11:30:00'))).toBe(true);
  await act(() => rig.network.set(true));
  await waitFor(() => expect(notificationPreferences(rig.app).state.getState().pending).toBe(false));
  expect(rig.fake.features.notificationPrefs.rows.get(rig.app.store.getState().session.userId!)?.daily_reminder_at).toBe('17:00');
  await fireEvent.press(within(screen.getByTestId('notify-reminder')).getByRole('switch'));
  await waitFor(() => expect(rig.notifier.scheduled).toEqual([]));
});

test('Hindi teen settings allow stricter quiet hours but reject a shorter window', async () => {
  await onboard(2010, 'hi');
  await renderRouter(appDir, { initialUrl: '/notification-settings' });
  await screen.findByTestId('SET-03');
  expect(screen.getByText('नोटिफ़िकेशन')).toBeTruthy();
  expect(screen.queryByTestId('notify-streak_saver')).toBeNull();
  expect(screen.queryByTestId('notify-news')).toBeNull();
  await fireEvent.press(screen.getByTestId('notify-quiet'));
  await screen.findByTestId('SET-05');
  const start = within(screen.getByTestId('notify-quiet-start')).getByRole('adjustable');
  const end = within(screen.getByTestId('notify-quiet-end')).getByRole('adjustable');
  await fireEvent(start, 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
  expect(screen.getByTestId('notify-quiet-save').props.accessibilityState.disabled).toBe(true);
  await fireEvent(start, 'accessibilityAction', { nativeEvent: { actionName: 'decrement' } });
  await fireEvent(start, 'accessibilityAction', { nativeEvent: { actionName: 'decrement' } });
  await fireEvent(end, 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
  await fireEvent.press(screen.getByTestId('notify-quiet-save'));
  await waitFor(() => expect(notificationPreferences(rig.app).state.getState().prefs).toMatchObject({ quiet_start: '20:45', quiet_end: '07:15' }));
});
