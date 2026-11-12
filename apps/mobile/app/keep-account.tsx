import { useAppStore } from '@smriti/app-core/react';
import { ApiError } from '@smriti/api-client';
import { Banner, Button, Illustration, Spinner, Text } from '@smriti/ui-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { StyleSheet } from 'react-native';

import { dateText, loadAccountStatus, problemOf, problemText } from '../src/features/guardian/services';
import { useOnline } from '../src/features/guardian/ui';
import { unwrap } from '../src/services/api';
import { useApp, useT } from '../src/services/context';
import { Screen, Stack } from '../src/ui/Screen';

/**
 * AUTH-17, keep your account: signed in again during the grace period. [Keep my account] cancels
 * the deletion (`DELETE /v1/account/deletion`); [Continue deleting] signs this phone out again.
 */
export default function KeepAccount() {
  const app = useApp();
  const t = useT();
  const qc = useQueryClient();
  const online = useOnline();
  const pet = useAppStore((s) => s.pet);
  const me = useQuery({ queryKey: ['account', 'status'], retry: false, queryFn: () => loadAccountStatus(app) });
  const [busy, setBusy] = useState<'keep' | 'delete' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [kept, setKept] = useState(false);
  const when = me.data?.scheduledFor ?? null;

  const keep = async () => {
    setBusy('keep');
    setError(null);
    try {
      await unwrap(app.api.DELETE('/v1/account/deletion'));
      app.track('account_delete_cancelled');
    } catch (err) {
      // Nothing scheduled any more is the outcome the learner wanted.
      if (!(err instanceof ApiError && err.code === 'not_scheduled')) {
        const p = problemOf(err);
        // Offline shows the offline banner, not a red error.
        if (p !== 'offline') setError(problemText(t, p));
        setBusy(null);
        return;
      }
    }
    await qc.invalidateQueries({ queryKey: ['account'] });
    setBusy(null);
    setKept(true);
  };

  const keepDeleting = async () => {
    setBusy('delete');
    await app.signOut().catch(() => undefined);
    router.replace('/' as Href);
  };

  if (me.isPending) return <Screen testID="AUTH-17"><Spinner label={t('auth:AUTH-17.keep')} /></Screen>;
  return (
    <Screen
      testID="AUTH-17"
      footer={
        kept ? (
          <Button label={t('auth:AUTH-23.continue')} onPress={() => router.replace('/learn' as Href)} testID="auth17-continue" />
        ) : (
          <>
            <Button label={t('auth:AUTH-17.keep')} loading={busy === 'keep'} disabled={!online || busy !== null || !when} onPress={() => void keep()} testID="auth17-keep" />
            <Button variant="ghost" label={t('auth:AUTH-17.continue_deleting')} loading={busy === 'delete'} disabled={busy !== null} onPress={() => void keepDeleting()} testID="auth17-continue-deleting" />
          </>
        )
      }
    >
      <Stack gap={16} style={styles.centre}>
        <Illustration name={pet?.species === 'dog' ? 'dog-celebrate' : 'cat-celebrate'} decorative width={200} height={200} />
        <Text variant="title" heading align="center" testID="auth17-title">
          {kept ? t('auth:AUTH-17.kept_toast') : when ? t('auth:AUTH-17.title', { date: dateText(when, app.ui.getState().locale) }) : t('auth:AUTH-17.kept_toast')}
        </Text>
        {!kept && when ? (
          <Text variant="body" align="center">
            {t('auth:AUTH-17.body')}
          </Text>
        ) : null}
        {!online || (me.isError && problemOf(me.error) === 'offline') ? <Banner tone="offline" icon="WifiSlash" text={t('auth:AUTH-30.offline_line')} testID="auth17-offline" /> : null}
        {error || (me.isError && problemOf(me.error) !== 'offline') ? (
          <Text variant="body" tone="error" align="center" testID="auth17-error">
            {error ?? problemText(t, problemOf(me.error))}
          </Text>
        ) : null}
      </Stack>
    </Screen>
  );
}

const styles = StyleSheet.create({
  centre: { alignItems: 'center' },
});
