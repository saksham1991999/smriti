import { Banner, Button, Spinner, Text, TopBar } from '@smriti/ui-native';
import { router, type Href } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { useApp, useT } from '../../services/context';
import { Screen } from '../../ui/Screen';
import type { Cached } from './game';

export const backToMe = () => (router.canGoBack() ? router.back() : router.replace('/me' as Href));

/** The loading and "didn't load" frames the pet room, shop and quests share. */
export function GameLoading({ testID, title, failed, onRetry }: { testID: string; title: string; failed: boolean; onRetry: () => void }) {
  const t = useT();
  return (
    <Screen testID={testID}>
      <TopBar title={title} onBack={backToMe} />
      <View style={styles.centre} accessibilityLiveRegion="polite">
        {failed ? (
          <>
            <Text variant="body" tone="muted" align="center" testID={`${testID}-error`}>
              {t('learn:WEB-01.load_error')}
            </Text>
            <Button variant="secondary" size="sm" label={t('learn:WEB-01.retry')} onPress={onRetry} style={styles.retry} />
          </>
        ) : (
          <Spinner label={t('ui:common.loading')} />
        )}
      </View>
    </Screen>
  );
}

/** Offline (or the server didn't answer): the saved copy, and when it was saved. */
export function SavedCopyBanner({ cached }: { cached: Cached<unknown> }) {
  const app = useApp();
  const t = useT();
  if (!cached.cached) return null;
  const time = new Intl.DateTimeFormat(app.ui.getState().locale === 'hi' ? 'hi-IN' : 'en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(cached.at));
  return <Banner tone="offline" icon="WifiSlash" text={`${t('me_money:SET-14.offline')} ${t('me_money:ME-01.offline', { time })}`} testID="game-offline" />;
}

const styles = StyleSheet.create({
  retry: { alignSelf: 'center' },
  centre: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, paddingVertical: 48 },
});
