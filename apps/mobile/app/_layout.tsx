import { AppStoreProvider } from '@smriti/app-core/react';
import type { ExamKey } from '@smriti/tokens';
import type { ScreenDescriptor } from '@smriti/tokens/ui';
import { createI18n } from '@smriti/i18n';
import { Button, ScreenFrame, Text, UIProvider, useTheme } from '@smriti/ui-native';
import { smritiFonts } from '@smriti/ui-native/fonts';
import { hashKey, useQueryClient } from '@tanstack/react-query';
import { useFonts } from 'expo-font';
import { getLocales } from 'expo-localization';
import { router, Stack, usePathname, type Href } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, useColorScheme, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { tabsFor, useExperience } from '../src/features/little/experience';
import { bundledIllustrations } from '../src/seed/illustrations';
import type { SmritiApp } from '../src/services/app';
import { TimeLimitGuard } from '../src/features/parent/TimeLimitGuard';
import { DeletionGuard } from '../src/features/guardian/DeletionGuard';
import type { MyConsent } from '../src/features/guardian/services';
import { guardianKeys } from '../src/features/guardian/ui';
import { DuelInviteHost } from '../src/features/social/DuelInvite';
import { AppProvider, useApp, useUiState } from '../src/services/context';
import { getDeviceApp } from '../src/services/device';
import { readClientEnv } from '../src/env';
import { routeForLink } from '../src/services/links';

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

const resolveAsset = (name: string) => bundledIllustrations[name];
// 3D icon loops come from the content CDN ({CDN}/c/assets/{sha256}.webp); without a CDN the stills show.
const cdn = readClientEnv().CDN_BASE_URL;
const contentBaseUrl = cdn ? `${cdn.replace(/\/$/, '')}/c/` : undefined;
const SHELL_DESCRIPTOR: ScreenDescriptor = {
  id: 'MOBILE-SHELL',
  area: 'Shared chrome',
  phase: '1',
  route: '/learn',
  primaryAction: 'Navigate to a learning area',
  entryRoutes: ['/'],
  exitRoutes: ['/learn', '/labs', '/practice', '/me'],
  platforms: ['mobile'],
  locales: ['en', 'hi'],
  localeKeys: [],
  states: { ready: 'required', loading: 'optional', empty: 'optional', error: 'optional', offline: 'optional', proLocked: 'optional', minorGuardianGate: 'optional', permissionDenied: 'optional', signedOut: 'optional', notFound: 'optional' },
  deepLinks: [],
  analyticsEvents: [],
  assetSlots: ['neutral', 'pet'],
};

export default function RootLayout() {
  const [fontsLoaded] = useFonts(smritiFonts);
  const [app, setApp] = useState<SmritiApp | null>(null);
  const [bootFailed, setBootFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    const start = async () => {
      const a = await getDeviceApp();
      if (!a.ui.getState().ready) await a.boot();
      if (alive) setApp(a);
    };
    // A boot that throws (storage busy at launch) gets one more try, then the retry screen.
    setBootFailed(false);
    void start().catch(() => (alive ? start() : undefined)).catch(() => {
      if (alive) setBootFailed(true);
    });
    return () => {
      alive = false;
    };
  }, [attempt]);
  const ready = Boolean(app) && fontsLoaded;
  useEffect(() => {
    // A tapped reminder or push: report it (R34) and open its screen. Only once `ready` has mounted
    // the Stack below (expo-router cannot navigate before): a cold-start tap waits in the notifier's
    // queue until then, also when the fonts load after the app has booted.
    if (!app || !ready) return;
    return app.deps.notifier.onOpened(({ url, id }) => {
      void app.notificationOpened(id);
      if (app.ui.getState().onboarding.completedAt) router.push(routeForLink(url) as Href);
    });
  }, [app, ready]);
  useEffect(() => {
    if (ready || bootFailed) void SplashScreen.hideAsync().catch(() => undefined);
  }, [ready, bootFailed]);
  if (bootFailed) return <BootFailed onRetry={() => setAttempt((n) => n + 1)} />;
  if (!app || !fontsLoaded) return null;
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <AppProvider app={app}>
          <AppStoreProvider store={app.store}>
            <Themed variant={app.deps.variant.id as ExamKey} />
          </AppStoreProvider>
        </AppProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

/** Shown when the app cannot start after two tries: the copy in the device's language, and a retry. */
function BootFailed({ onRetry }: { onRetry: () => void }) {
  const locale = getLocales()[0]?.languageCode === 'hi' ? 'hi' : 'en';
  const system = useColorScheme();
  return (
    <UIProvider mode={system === 'dark' ? 'dark' : 'light'} locale={locale}>
      <BootFailedBody locale={locale} onRetry={onRetry} />
    </UIProvider>
  );
}

function BootFailedBody({ locale, onRetry }: { locale: 'en' | 'hi'; onRetry: () => void }) {
  const theme = useTheme();
  const t = useMemo(() => createI18n({ locale, brand: '' }).t, [locale]);
  return (
    <View style={[styles.boot, { backgroundColor: theme.colors.surface }]}>
      <Text variant="heading" heading align="center">
        {t('ui:boot.failed')}
      </Text>
      <Button label={t('ui:boot.retry')} onPress={onRetry} testID="boot-retry" />
    </View>
  );
}

const styles = StyleSheet.create({
  boot: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24 },
});

function Themed({ variant }: { variant: ExamKey }) {
  const app = useApp();
  // The exit routes follow the tabs shown, so /friends is listed only while its tab is on.
  const tabs = tabsFor(app, useExperience());
  const queries = useQueryClient();
  useEffect(() => {
    // A screen's `GET /v1/guardian/consent` (a grant, a withdrawal) reaches the analytics policy at
    // once, not only at the next boot or foreground. A query the cache dropped (another account) is skipped.
    const hash = hashKey(guardianKeys.consent);
    const cache = queries.getQueryCache();
    return cache.subscribe((e) => {
      const userId = app.store.getState().session.userId;
      const data = e.query.state.data as MyConsent | undefined;
      if (e.type === 'updated' && e.query.queryHash === hash && cache.get(hash) === e.query && userId && data) app.noteGuardianConsent(userId, data);
    });
  }, [app, queries]);
  const pref = useUiState((s) => s.themePref);
  const locale = useUiState((s) => s.locale);
  const system = useColorScheme();
  const lastAuth = useUiState((s) => s.lastAuth);
  const pathname = usePathname();
  useEffect(() => {
    if (lastAuth?.kind === 'guardian_merge' && pathname !== '/sign-in') {
      router.push({ pathname: '/sign-in', params: { mode: 'hard', reason: 'restore' } });
    }
  }, [lastAuth, pathname]);
  const mode = pref === 'system' ? (system === 'dark' ? 'dark' : 'light') : pref;
  return (
    <UIProvider mode={mode} exam={variant} locale={locale} resolveAsset={resolveAsset} contentBaseUrl={contentBaseUrl}>
      <ScreenFrame descriptor={{ ...SHELL_DESCRIPTOR, exitRoutes: tabs.map((k) => `/${k}`) }} state="ready" testID="mobile-shell">
        <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
        <Stack screenOptions={{ headerShown: false, animation: 'slide_from_right' }}>
          <Stack.Screen name="lesson/[topicId]" options={{ gestureEnabled: false, animation: 'slide_from_bottom' }} />
          <Stack.Screen name="sign-in" options={{ presentation: 'transparentModal', animation: 'fade' }} />
          <Stack.Screen name="paywall" options={{ presentation: 'modal' }} />
        </Stack>
        <TimeLimitGuard />
        <DeletionGuard />
        {/* SOC-20: a friend's live duel invite, over the tabs but never over a quiet screen. */}
        <DuelInviteHost />
      </ScreenFrame>
    </UIProvider>
  );
}
