import { AppStoreProvider } from '@smriti/app-core/react';
import type { ExamKey } from '@smriti/tokens';
import { UIProvider } from '@smriti/ui-native';
import { smritiFonts } from '@smriti/ui-native/fonts';
import { useFonts } from 'expo-font';
import { router, Stack, usePathname, type Href } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { useColorScheme } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { bundledIllustrations } from '../src/seed/illustrations';
import type { SmritiApp } from '../src/services/app';
import { TimeLimitGuard } from '../src/features/parent/TimeLimitGuard';
import { AppProvider, useUiState } from '../src/services/context';
import { getDeviceApp } from '../src/services/device';
import { routeForLink } from '../src/services/links';

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

const resolveAsset = (name: string) => bundledIllustrations[name];

export default function RootLayout() {
  const [fontsLoaded] = useFonts(smritiFonts);
  const [app, setApp] = useState<SmritiApp | null>(null);
  useEffect(() => {
    let alive = true;
    void getDeviceApp().then(async (a) => {
      if (!a.ui.getState().ready) await a.boot();
      if (alive) setApp(a);
    });
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    if (!app) return;
    // A tapped reminder or push: report it (R34) and open its screen.
    return app.deps.notifier.onOpened(({ url, id }) => {
      void app.notificationOpened(id);
      if (app.ui.getState().onboarding.completedAt) router.push(routeForLink(url) as Href);
    });
  }, [app]);
  const ready = Boolean(app) && fontsLoaded;
  useEffect(() => {
    if (ready) void SplashScreen.hideAsync().catch(() => undefined);
  }, [ready]);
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

function Themed({ variant }: { variant: ExamKey }) {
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
    <UIProvider mode={mode} exam={variant} locale={locale} resolveAsset={resolveAsset}>
      <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false, animation: 'slide_from_right' }}>
        <Stack.Screen name="lesson/[topicId]" options={{ gestureEnabled: false, animation: 'slide_from_bottom' }} />
        <Stack.Screen name="sign-in" options={{ presentation: 'transparentModal', animation: 'fade' }} />
        <Stack.Screen name="paywall" options={{ presentation: 'modal' }} />
      </Stack>
      <TimeLimitGuard />
    </UIProvider>
  );
}
