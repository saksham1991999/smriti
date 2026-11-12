import { Button, Card, Icon, PetLine, Spinner, Text, TopBar, useUI } from '@smriti/ui-native';
import { useAppStore } from '@smriti/app-core/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { askHref, cancelConsentRequest, durationText, forgetRequest, heldRequest, loadRequestStatus, problemOf, problemText, type Problem, type Scope } from '../../src/features/guardian/services';
import { ConsentResult } from '../../src/features/guardian/ui';
import { QrCode } from '../../src/features/social/QrCode';
import { shareOrCopy } from '../../src/features/social/ui';
import { useApp, useT } from '../../src/services/context';
import { Screen, Stack } from '../../src/ui/Screen';
import { useOnline } from '../../src/ui/hooks';

/**
 * AUTH-21, send a link or QR and wait (polls every 5 s while open), then AUTH-23 on the answer.
 * `?id=` opens one request's result, as the `consent_decided` push does.
 */
export default function ConsentWait() {
  const app = useApp();
  const t = useT();
  const qc = useQueryClient();
  const online = useOnline();
  const { reducedMotion } = useUI();
  const pet = useAppStore((s) => s.pet);
  const params = useLocalSearchParams<{ id?: string }>();
  const held = useQuery({ queryKey: ['guardian', 'held'], queryFn: () => heldRequest(app) });
  const h = held.data && (!params.id || params.id === held.data.id) ? held.data : null;
  const id = params.id ?? h?.id ?? null;
  const status = useQuery({ queryKey: ['guardian', 'request', id], enabled: Boolean(id), retry: false, refetchInterval: online ? 5000 : false, queryFn: () => loadRequestStatus(app, id!) });
  const [, tick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (held.isFetched && !id) router.replace(askHref('social', '/me') as Href);
  }, [held.isFetched, id]);

  const st = status.data?.status;
  const expiredHere = h ? Date.parse(h.expires_at) <= app.now() : false;
  const expired = st === 'expired' || st === 'cancelled' || (expiredHere && (!st || st === 'pending'));
  useEffect(() => {
    if (expired) app.track('guardian_consent_expired', { channel: 'link' });
  }, [expired, app]);

  const from = h?.from ?? '/me';
  const scope: Scope = h?.scopes.find((s) => s !== 'account') ?? status.data?.scopes.find((s) => s !== 'account') ?? 'social';
  const finish = async () => {
    await forgetRequest(app);
    await qc.invalidateQueries({ queryKey: ['guardian'] });
    await qc.invalidateQueries({ queryKey: ['social'] });
    router.replace(from as Href);
  };

  if (st === 'granted' || st === 'declined' || expired) {
    return (
      <Screen testID="AUTH-23">
        <ConsentResult status={st === 'granted' ? 'granted' : st === 'declined' ? 'declined' : 'expired'} scopes={status.data?.granted_scopes ?? []} retryAt={status.data?.retry_at ?? null} onContinue={() => void finish()} onSendNew={() => void forgetRequest(app).then(() => router.replace(askHref(scope, from) as Href))} />
      </Screen>
    );
  }

  const share = async () => {
    if (!h) return;
    const out = await shareOrCopy(t('auth:AUTH-21.share_message', { app_name: app.appName(), link: h.link }), h.link);
    if (out === 'copied') setCopied(true);
    if (out !== 'failed') app.track('guardian_consent_link_shared', { via: out === 'copied' ? 'copy' : 'share_sheet' });
  };
  const cancel = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await cancelConsentRequest(app, id!);
      await qc.invalidateQueries({ queryKey: ['guardian'] });
      router.replace(from as Href);
    } catch (err) {
      setProblem(problemOf(err));
    } finally {
      setBusy(false);
    }
  };

  const cancelButton = <Button variant="ghost" label={t('auth:AUTH-21.cancel')} loading={busy} disabled={busy || !online} onPress={() => void cancel()} testID="auth21-cancel" />;
  // A request made on another phone (or before a reinstall): no code or QR here, but it can still be waited on or cancelled.
  if (!h) {
    return (
      <Screen testID="AUTH-21">
        <TopBar onBack={() => router.replace(from as Href)} />
        {status.data?.status === 'pending' ? (
          <>
            <Text variant="title" heading>
              {t('auth:AUTH-21.waiting')}
            </Text>
            <Text variant="caption" tone="muted">
              {t('auth:AUTH-21.expires', { duration: durationText(Date.parse(status.data.expires_at) - app.now(), app.ui.getState().locale) })}
            </Text>
            {cancelButton}
          </>
        ) : status.isError ? (
          <Text variant="body" tone="error" testID="auth21-problem">
            {problemText(t, problemOf(status.error))}
          </Text>
        ) : (
          <Spinner label={t('auth:AUTH-21.waiting')} />
        )}
      </Screen>
    );
  }

  return (
    <Screen testID="AUTH-21">
      <TopBar onBack={() => router.replace(from as Href)} />
      <Text variant="title" heading>
        {t('auth:AUTH-21.title')}
      </Text>
      <Text variant="body">{t('auth:AUTH-21.body')}</Text>
      <Card>
        <Stack gap={12} style={styles.centre}>
          <QrCode value={h.link} label={t('auth:AUTH-21.title')} testID="auth21-qr" />
          <Text variant="caption" tone="muted" align="center" testID="auth21-link">
            {h.link}
          </Text>
        </Stack>
      </Card>
      <Button icon="PaperPlaneRight" label={copied ? t('auth:AUTH-21.copied_toast') : Platform.OS === 'web' ? t('auth:AUTH-21.copy') : t('auth:AUTH-21.share')} onPress={() => void share()} testID="auth21-share" />
      <View accessibilityLiveRegion="polite" style={styles.waiting} testID="auth21-waiting">
        {reducedMotion || !online ? <Icon name="Clock" color="inkMuted" /> : <Spinner label={t('auth:AUTH-21.waiting')} />}
        <View style={styles.grow}>
          <Text variant="label">{online ? t('auth:AUTH-21.waiting') : t('auth:WEB-07.link_offline')}</Text>
          <Text variant="caption" tone="muted">
            {t('auth:AUTH-21.expires', { duration: durationText(Date.parse(h.expires_at) - app.now(), app.ui.getState().locale) })}
          </Text>
        </View>
      </View>
      {problem ? (
        <Text variant="body" tone="error" testID="auth21-problem">
          {problemText(t, problem)}
        </Text>
      ) : null}
      {pet ? <PetLine pet={{ species: pet.species === 'dog' ? 'dog' : 'cat', mood: 'happy' }} petName={pet.name} text={t('auth:AUTH-21.pet_line')} /> : null}
      {cancelButton}
    </Screen>
  );
}

const styles = StyleSheet.create({
  centre: { alignItems: 'center' },
  waiting: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 },
  grow: { flex: 1, minWidth: 0 },
});
