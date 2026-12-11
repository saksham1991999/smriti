import { router } from 'expo-router';
import { act, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import path from 'node:path';

import { deviceLimits } from '../src/features/parent/limits';
import { provideAppForTests } from '../src/services/device';
import { onboardLittle } from './features.helpers';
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
  jest.useRealTimers();
  jest.restoreAllMocks();
});

/**
 * SET-19 with a pending ask. The clock is fake: the 15 s poll and the 1.2 s return are advanced by hand.
 * `check` answers each poll of the parent's reply.
 */
async function openTimesUp(check: () => Promise<unknown>) {
  await onboardLittle(rig);
  const limits = deviceLimits(rig.app);
  limits.store.setState({ request: { id: 'req-1', status: 'pending', minutes: 15 } as never });
  jest.spyOn(limits, 'checkRequest').mockImplementation(check as never);
  jest.spyOn(router, 'canGoBack').mockReturnValue(false);
  const replace = jest.spyOn(router, 'replace').mockImplementation(() => undefined);
  jest.useFakeTimers();
  await renderRouter(appDir, { initialUrl: '/times-up' });
  await screen.findByTestId('SET-19', {}, { timeout: 10_000 });
  return { replace };
}

test('an approved ask shows the confirmation, then goes back', async () => {
  const { replace } = await openTimesUp(async () => ({ status: 'allowed' }));
  await act(async () => {
    jest.advanceTimersByTime(15_000);
  });
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/learn'), { timeout: 4_000 });
  expect(screen.getByTestId('set19-status').props.children).toBe(rig.app.t('me_money:SET-19.approved'));
});

test('a check that answers after the screen has gone does not navigate', async () => {
  let answer!: (r: unknown) => void;
  const { replace } = await openTimesUp(() => new Promise((resolve) => { answer = resolve; }));
  await act(async () => {
    jest.advanceTimersByTime(15_000); // the poll starts; its check is still pending
  });
  await screen.unmount();
  await act(async () => {
    answer({ status: 'allowed' });
  });
  await act(async () => {
    jest.advanceTimersByTime(1_500);
  });
  expect(replace).not.toHaveBeenCalled();
});

test('an approval that lands under another screen does not return until focus', async () => {
  const { replace } = await openTimesUp(async () => ({ status: 'allowed' }));
  const back = jest.spyOn(router, 'back').mockImplementation(() => undefined);
  jest.spyOn(router, 'canGoBack').mockReturnValue(true);
  await act(async () => {
    router.push('/grown-ups');
  });
  await act(async () => {
    jest.advanceTimersByTime(15_000);
  });
  await act(async () => {
    jest.advanceTimersByTime(1_500);
  });
  expect(back).not.toHaveBeenCalled();
  expect(replace).not.toHaveBeenCalled();
  back.mockRestore();
  await act(async () => {
    router.back();
  });
  const returned = jest.spyOn(router, 'back').mockImplementation(() => undefined);
  await act(async () => {
    jest.advanceTimersByTime(1_500);
  });
  expect(returned).toHaveBeenCalled();
});

test('an approved ask does not navigate when the screen unmounts before the return', async () => {
  const { replace } = await openTimesUp(async () => ({ status: 'allowed' }));
  await act(async () => {
    jest.advanceTimersByTime(15_000);
  });
  await waitFor(() => expect(screen.getByTestId('set19-status').props.children).toBe(rig.app.t('me_money:SET-19.approved')));
  await screen.unmount();
  await act(async () => {
    jest.advanceTimersByTime(1_500);
  });
  expect(replace).not.toHaveBeenCalled();
});
