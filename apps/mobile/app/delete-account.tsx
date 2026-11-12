import { useAppStore } from '@smriti/app-core/react';
import { ApiError } from '@smriti/api-client';
import { AppleButton, Button, Card, Chip, Icon, Illustration, Text, TopBar, useTheme } from '@smriti/ui-native';
import type { IconName } from '@smriti/tokens/ui';
import { router, type Href } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Linking, Platform, StyleSheet, View } from 'react-native';

import { pk, problemOf, problemText } from '../src/features/guardian/services';
import { createEphemeralSession } from '../src/features/guardian/session';
import { GuardianSignIn, useOnline } from '../src/features/guardian/ui';
import { unwrap } from '../src/services/api';
import { useApp, useT } from '../src/services/context';
import { Screen, Stack } from '../src/ui/Screen';

const ROWS: [IconName, 'row_1' | 'row_2' | 'row_3' | 'row_4' | 'row_5'][] = [
  ['Plant', 'row_1'],
  ['NotePencil', 'row_2'],
  ['UsersThree', 'row_3'],
  ['ChatCircleText', 'row_4'],
  ['CloudArrowUp', 'row_5'],
];

/** The store's own subscriptions page (AUTH-14): deleting the account doesn't stop a store charge. */
const STORE = Platform.OS === 'ios' ? { name: 'App Store', url: 'https://apps.apple.com/account/subscriptions' } : { name: 'Google Play', url: 'https://play.google.com/store/account/subscriptions' };

/**
 * AUTH-13 what goes (with the AUTH-14 Pro panel), AUTH-15 confirm it's you, AUTH-16 scheduled
 * (auth flow §6.8). The owner signs in again on a memory-only session; the deletion request goes
 * out with that fresh sign-in, so a different Google account never replaces this one.
 */
export default function DeleteAccount() {
  const app = useApp();
  const t = useT();
  const theme = useTheme();
  const online = useOnline();
  const userId = useAppStore((s) => s.session.userId);
  const pet = useAppStore((s) => s.pet);
  const pro = app.isPro();
  const g = useMemo(() => createEphemeralSession(app), [app]);
  const [step, setStep] = useState<1 | 2 | 'done'>(1);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [when, setWhen] = useState<string | null>(null);
  const [species] = useState(pet?.species === 'dog' ? 'dog' : 'cat');
  const grace = app.flags.get('auth.deletion_grace_days');
  const [apple, setApple] = useState(false);
  // Which provider confirmed it, and Apple's single-use code for token revocation (TN3194).
  const [proof, setProof] = useState<{ provider: 'google' | 'apple'; appleCode: string | null } | null>(null);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/settings' as Href));

  useEffect(() => () => void g.signOut(), [g]);
  useEffect(() => {
    if (step !== 'done') app.track('account_delete_step_viewed', { step: step === 1 ? '1' : '2', has_store_sub: pro });
  }, [app, step, pro]);
  useEffect(() => {
    if (Platform.OS === 'ios') void app.deps.apple.isAvailable().then(setApple).catch(() => setApple(false));
  }, [app]);

  /** The same account must answer: a different one is signed out at once and never used. */
  const confirmSame = async (provider: 'google' | 'apple', appleCode: string | null) => {
    if ((await g.userId()) !== userId) {
      await g.signOut();
      setError(t('auth:AUTH-15.wrong_account'));
      return;
    }
    setProof({ provider, appleCode });
    setConfirmed(true);
  };
  const reauth = async (dev?: { email: string; name: string }) => {
    setError(null);
    const r = await g.signIn(dev, userId ?? undefined);
    if (r === 'ok') await confirmSame('google', null);
    return r;
  };
  const reauthApple = async () => {
    setError(null);
    const r = await g.signInApple();
    if (r.outcome === 'ok') await confirmSame('apple', r.authorizationCode);
    else if (r.outcome !== 'cancelled') setError(problemText(t, r.outcome === 'offline' ? 'offline' : 'server'));
  };

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      const body = proof?.appleCode ? { apple_authorization_code: proof.appleCode, apple_client_id: app.deps.variant.bundleId } : undefined;
      const out = await unwrap(g.api.POST('/v1/account/deletion', { params: { header: { 'Idempotency-Key': app.newId() } }, ...(body ? { body } : {}) }));
      app.track('account_delete_requested', { provider: proof?.provider ?? 'google' });
      setWhen(out.scheduled_for);
      await g.signOut();
      // The server signed this account out everywhere; this phone starts again as a fresh guest.
      await app.signOut().catch(() => undefined);
      setStep('done');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'reauth_required') {
        await g.signOut();
        setConfirmed(false);
        setProof(null);
        setError(t(pk('auth:AUTH-15.reauth_required')));
      } else setError(problemText(t, problemOf(err)));
    } finally {
      setBusy(false);
    }
  };

  if (step === 'done') {
    const date = when ? new Intl.DateTimeFormat(app.ui.getState().locale === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(when)) : '';
    return (
      <Screen testID="AUTH-16" footer={<Button label={t('auth:AUTH-16.done')} onPress={() => router.replace('/' as Href)} testID="auth16-done" />}>
        <Stack gap={16} style={styles.centre}>
          <Illustration name={`${species}-wave`} decorative width={200} height={200} />
          <Text variant="title" heading align="center" testID="auth16-title">
            {t('auth:AUTH-16.title', { date })}
          </Text>
          <Text variant="body" align="center">
            {t('auth:AUTH-16.body', { date })}
          </Text>
        </Stack>
      </Screen>
    );
  }

  // The catalogue has only "Step 1 of 2" (EN and HI both carry the digit), so step 2 swaps it.
  const chip = (n: 1 | 2) => <Chip kind="status" tone="sunken" label={n === 1 ? t('auth:AUTH-13.step_chip') : t('auth:AUTH-13.step_chip').replace('1', '2')} />;

  if (step === 2) {
    return (
      <Screen testID="AUTH-15" footer={confirmed ? <Button variant="destructive" label={t('auth:AUTH-15.delete')} loading={busy} disabled={busy || !online} onPress={() => void remove()} testID="auth15-delete" /> : undefined}>
        <TopBar onBack={() => setStep(1)} trailing={chip(2)} />
        <Text variant="title" heading>
          {t('auth:AUTH-15.title')}
        </Text>
        {confirmed ? (
          <View accessibilityLiveRegion="polite" style={[styles.ok, { backgroundColor: theme.colors.successTint, borderRadius: theme.radius.card }]} testID="auth15-confirmed">
            <Icon name="CheckCircle" color="successText" />
            <Text variant="label">{t('auth:AUTH-15.confirmed')}</Text>
          </View>
        ) : (
          <>
            <Text variant="body">{t(pk('auth:AUTH-15.reauth_required'))}</Text>
            <GuardianSignIn signIn={reauth} disabled={!online} error={error} />
            {apple ? <AppleButton disabled={!online} onPress={() => void reauthApple()} testID="auth15-apple" /> : null}
          </>
        )}
        {confirmed && error ? (
          <Text variant="body" tone="error" testID="auth15-error">
            {error}
          </Text>
        ) : null}
        <Button variant="ghost" label={t('auth:AUTH-15.cancel')} onPress={back} testID="auth15-cancel" />
      </Screen>
    );
  }

  return (
    <Screen
      testID="AUTH-13"
      footer={
        <>
          <Button variant="secondary" label={t('auth:AUTH-13.keep')} onPress={back} testID="auth13-keep" />
          <Button variant="destructive" label={t('auth:AUTH-13.continue')} accessibilityLabel={`${t('auth:AUTH-13.continue')}: ${t('auth:AUTH-13.title')}`} disabled={!online} onPress={() => setStep(2)} testID="auth13-continue" />
        </>
      }
    >
      <TopBar onBack={back} trailing={chip(1)} />
      <Text variant="title" heading>
        {t('auth:AUTH-13.title')}
      </Text>
      <Text variant="heading">{t('auth:AUTH-13.deleted_heading')}</Text>
      <Card>
        <View accessibilityRole="list" style={styles.list}>
          {ROWS.map(([icon, k]) => (
            <Stack key={k} row gap={12} style={styles.row}>
              <Icon name={icon} color="inkMuted" />
              <Text variant="body" style={styles.grow}>
                {t(`auth:AUTH-13.${k}`)}
              </Text>
            </Stack>
          ))}
        </View>
      </Card>
      <Text variant="heading">{t('auth:AUTH-13.kept_heading')}</Text>
      <Card>
        <Stack row gap={12} style={styles.row}>
          <Icon name="CreditCard" color="inkMuted" />
          <Text variant="body" style={styles.grow}>
            {t('auth:AUTH-13.kept_row')}
          </Text>
        </Stack>
      </Card>
      {/* The DPDP copy goes out before the deletion: ME-23 makes it and lists it. */}
      <Button variant="secondary" icon="DownloadSimple" label={t('auth:AUTH-13.download_link')} disabled={!online} onPress={() => router.push('/exports' as Href)} testID="auth13-export" />
      {pro ? (
        <Card tone="sunken" testID="auth14-panel">
          <Stack gap={12}>
            <Stack row gap={12}>
              <Icon name="CreditCard" />
              <Text variant="heading" style={styles.grow}>
                {t('auth:AUTH-14.title_store', { store: STORE.name })}
              </Text>
            </Stack>
            <Text variant="body">{t('auth:AUTH-14.body_store', { store: STORE.name })}</Text>
            <Button variant="secondary" label={t('auth:AUTH-14.open_store', { store: STORE.name })} disabled={!online} onPress={() => void Linking.openURL(STORE.url)} testID="auth14-open-store" />
            <Text variant="caption" tone="muted">
              {t('auth:AUTH-14.period_note')}
            </Text>
          </Stack>
        </Card>
      ) : null}
      <Stack row gap={12}>
        <Icon name="Clock" size={20} color="inkMuted" />
        <Text variant="body" style={styles.grow}>
          {t('auth:AUTH-13.grace_line', { grace_days: grace })}
        </Text>
      </Stack>
      {!online ? (
        <Text variant="body" tone="muted" testID="auth13-offline">
          {t(pk('auth:AUTH-13.offline'))}
        </Text>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  centre: { alignItems: 'center' },
  list: { gap: 0 },
  // Every row gets the same padding, so one- and two-line rows sit evenly (no crowding).
  row: { minHeight: 48, paddingVertical: 10 },
  grow: { flex: 1, minWidth: 0 },
  ok: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, minHeight: 56 },
});
