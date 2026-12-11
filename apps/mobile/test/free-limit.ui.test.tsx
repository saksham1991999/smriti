/**
 * PRC-17, the free limit sheet, rendered on its own. A child's [Ask a grown-up] goes to the parent
 * gate (SET-13), never to the purchase paywall.
 */
import { AppStoreProvider } from '@smriti/app-core/react';
import { UIProvider } from '@smriti/ui-native';
import { render } from '@testing-library/react-native';
import { router } from 'expo-router';
import { fireEvent, screen, waitFor } from 'expo-router/testing-library';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AppProvider } from '../src/services/context';
import { provideAppForTests } from '../src/services/device';
import { FreeLimitSheet } from '../src/ui/FreeLimitSheet';
import { createTestApp, type TestRig } from './harness';

let rig: TestRig;

beforeEach(() => {
  rig = createTestApp({ variant: 'all' });
  provideAppForTests(rig.app);
});

afterEach(() => {
  rig.app.stop();
  provideAppForTests(null);
});

async function openSheet() {
  await render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <AppProvider app={rig.app}>
        <AppStoreProvider store={rig.app.store}>
          <UIProvider mode="light">
            <FreeLimitSheet open onOpenChange={() => undefined} kind="daily_cap" limit={5} trigger="practice" />
          </UIProvider>
        </AppStoreProvider>
      </AppProvider>
    </SafeAreaProvider>,
  );
}

test('a child at the free limit goes to the grown-up gate, not the paywall', async () => {
  await rig.app.boot();
  jest.spyOn(rig.app, 'ageBand').mockReturnValue('10_12');
  const push = jest.spyOn(router, 'push').mockImplementation(() => undefined);
  await openSheet();
  await waitFor(() => expect(screen.getByTestId('limit-grown-up')).toBeTruthy());
  fireEvent.press(screen.getByTestId('limit-grown-up'));
  expect(push).toHaveBeenCalledWith('/grown-ups');
  expect(push).not.toHaveBeenCalledWith(expect.objectContaining({ pathname: '/paywall' }));
  push.mockRestore();
});

test('a grown-up sees the store price in the sheet, not the configured default', async () => {
  await rig.app.boot();
  jest.spyOn(rig.app.billing, 'offers').mockResolvedValue([{ productId: 'pro', introPricePaise: 100, pricePaise: 9900, period: 'month', introEligible: true }]);
  await openSheet();
  rig.app.ui.setState({ config: { ...rig.app.ui.getState().config, pricing: { intro_paise: 100, monthly_paise: 14900 } } });
  await waitFor(() => expect(screen.getByText('Try Pro for ₹1')).toBeTruthy());
  expect(screen.getByText('₹99/month after the first month. Cancel anytime.')).toBeTruthy();
});
