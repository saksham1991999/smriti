import { DevAuthClient, SupabaseAuthClient } from '@smriti/app-core';
import { useAppStore } from '@smriti/app-core/react';
import { AppleButton, Button, Chip, GoogleButton, Illustration, Text, TrustLine, useTheme } from '@smriti/ui-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { LinkOutcome } from '../src/services/app';
import { useApp, useT, useUiState } from '../src/services/context';
import { BuddyLine } from '../src/ui/Onboarding';
import { Screen } from '../src/ui/Screen';

type Reason = 'lesson_3' | 'streak_day_2' | 'save_progress' | 'start_trial' | 'restore';

/**
 * AUTH-01 (soft prompt, guest), AUTH-02 (hard gate: Pro, restore), AUTH-04 (signing in) and
 * AUTH-06 (saved). Google links the guest in place, so nothing moves (TRD §6). Locally the Google
 * provider is the dev one: a test email stands in for a Google account (WEB-01 dev strings).
 */
export default function SignIn() {
  const app = useApp();
  const t = useT();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ mode?: string; reason?: string; then?: string; from?: string }>();
  const reason: Reason = (['lesson_3', 'streak_day_2', 'save_progress', 'start_trial', 'restore'] as const).find((r) => r === params.reason) ?? (params.mode === 'hard' ? 'restore' : 'save_progress');
  const soft = params.mode !== 'hard';
  const pet = useAppStore((s) => s.pet);
  const streak = useAppStore((s) => s.streak);
  const lessons = useUiState((s) => s.lessonsCompleted);
  const lastAuth = useUiState((s) => s.lastAuth);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<LinkOutcome | null>(null);
  const [devOpen, setDevOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [apple, setApple] = useState(false);
  const dev = app.deps.google.kind === 'dev';
  const supabase = app.auth instanceof SupabaseAuthClient;
  const devAuth = app.auth instanceof DevAuthClient;
  // Google: the dev form on dev auth, or Supabase's system-browser flow (SmritiApp.continueWithGoogle).
  // The native Google module is not linked (NativeGoogleSignIn always fails), so any other pairing
  // would be a dead button.
  const showGoogle = dev ? devAuth : supabase && Boolean(app.deps.oauthBrowser);
  // Apple: iOS only, with an auth client that can take its token (dev Apple or Supabase).
  const appleAuth = Platform.OS === 'ios' && (supabase || devAuth);
  const petName = pet?.name ?? '';

  useEffect(() => {
    if (appleAuth) void app.deps.apple.isAvailable().then(setApple).catch(() => setApple(false));
  }, [app, appleAuth]);

  useEffect(() => {
    if (lastAuth?.kind === 'restored' && (outcome === null || outcome.status === 'merge_pending')) {
      const recovered = app.merge.consumeRecoveredCompletion();
      if (recovered || outcome?.status === 'merge_pending') setOutcome({ status: 'restored' });
    }
    if ((outcome === null || outcome.status === 'merge_pending') && lastAuth?.kind === 'guardian_merge') setOutcome({ status: 'guardian_merge' });
  }, [app, lastAuth, outcome]);

  const close = () => (params.from !== 'lesson_end' && router.canGoBack() ? router.back() : router.replace('/learn' as Href));
  const done = () => {
    if (params.then === 'paywall') router.replace({ pathname: '/paywall', params: { from: 'sign_in' } });
    else close();
  };
  const run = async (fn: () => Promise<LinkOutcome>) => {
    setBusy(true);
    const r = await fn().catch((): LinkOutcome => ({ status: 'error', code: 'unknown' }));
    setBusy(false);
    setOutcome(r);
  };
  const google = () => {
    if (dev) setDevOpen(true);
    else void run(() => app.continueWithGoogle());
  };
  const submitDev = () => {
    if (!email.includes('@')) return;
    setDevOpen(false);
    void run(() => app.continueWithGoogle({ email: email.trim(), name: name.trim() || email.split('@')[0]! }));
  };
  const later = async () => {
    if (soft) await app.softLater();
    close();
  };

  if (outcome?.status === 'linked' || outcome?.status === 'restored') {
    const restored = outcome.status === 'restored';
    const days = streak?.current ?? 0;
    return (
      <Screen testID="AUTH-06" footer={<Button label={t('auth:AUTH-06.continue')} onPress={done} fullWidth testID="auth-done" />}>
        <View style={styles.center}>
          <Illustration name="ui-signin-saved" decorative width={200} height={160} />
          <Text variant="display" heading align="center">
            {restored ? t('auth:AUTH-06.title_restore_no_name') : days > 1 ? t('auth:AUTH-06.toast_line_1_link', { pet_name: petName, n: days }) : t('auth:AUTH-06.toast_line_1_link_first_day', { pet_name: petName })}
          </Text>
          {restored ? (
            <Text variant="body" tone="muted" align="center">
              {days ? t('auth:AUTH-06.line_restore', { n: days }) : t('auth:AUTH-06.line_restore_no_streak')}
            </Text>
          ) : email ? (
            <Text variant="body" tone="muted" align="center">
              {t('auth:AUTH-06.toast_line_2', { email })}
            </Text>
          ) : null}
        </View>
        <BuddyLine text={t('auth:AUTH-06.pet_line_restore_card')} />
      </Screen>
    );
  }

  if (outcome?.status === 'merge_needed' || outcome?.status === 'merge_pending' || outcome?.status === 'guardian_merge') {
    const pending = outcome.status === 'merge_pending';
    const guardian = outcome.status === 'guardian_merge';
    return (
      <Screen testID={guardian ? 'AUTH-09' : pending ? 'AUTH-08' : 'AUTH-07'} footer={
        <View style={styles.form}>
          {guardian ? <>
            <Button label={t('auth:AUTH-09.parent_secondary')} loading={busy} disabled={busy} onPress={() => void run(() => app.resolveGuardianMerge(true))} fullWidth testID="auth-09-learn" />
            <Button label={t('auth:AUTH-09.parent_primary')} variant="secondary" disabled={busy} onPress={() => void run(() => app.resolveGuardianMerge(false))} fullWidth testID="auth-09-different" />
          </> : <>
            {!pending ? <Button label={t('auth:AUTH-07.yes')} loading={busy} disabled={busy} onPress={() => void run(() => app.mergeGuestProgress())} fullWidth testID="auth-07-add" /> : null}
            <Button label={t('ui:common.back')} variant="secondary" disabled={busy} onPress={pending ? close : () => setOutcome(null)} fullWidth />
          </>}
        </View>
      }>
        <Text variant="display" heading>
          {t(guardian ? 'auth:AUTH-09.parent_title' : pending ? 'auth:AUTH-08.pending_title' : 'auth:AUTH-07.title')}
        </Text>
        <Text variant="body" tone="muted">
          {t(guardian ? 'auth:AUTH-09.parent_body_without_count' : pending ? 'auth:AUTH-08.pending_line' : 'auth:AUTH-07.confirm_without_counts')}
        </Text>
      </Screen>
    );
  }

  const title = soft ? t(`auth:AUTH-01.title_${reason === 'lesson_3' || reason === 'streak_day_2' ? reason : 'save_progress'}`, { pet_name: petName }) : t(`auth:AUTH-02.title_${reason === 'start_trial' ? 'start_trial' : 'restore'}`);
  const line = soft ? t(`auth:AUTH-01.reason_${reason === 'lesson_3' || reason === 'streak_day_2' ? reason : 'save_progress'}`, { pet_name: petName }) : t(`auth:AUTH-02.reason_${reason === 'start_trial' ? 'start_trial' : 'restore'}`);

  const input = [styles.input, { backgroundColor: theme.colors.surfaceSunken, color: theme.colors.ink, borderRadius: theme.radius.md }];
  // Locally there is no Google: the dev form stands in for the account picker (sync contract "Dev auth").
  const devForm = (
    <View style={styles.form} testID="dev-google">
      <Text variant="heading">{app.tPending('learn:WEB-01.dev_sign_in_title')}</Text>
      <Text variant="caption" tone="muted">
        {app.tPending('learn:WEB-01.dev_sign_in_body')}
      </Text>
      <TextInput value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" placeholder={app.tPending('learn:WEB-01.dev_email')} placeholderTextColor={theme.colors.inkMuted} accessibilityLabel={app.tPending('learn:WEB-01.dev_email')} style={input} testID="dev-email" />
      {email && !email.includes('@') ? (
        <Text variant="caption" tone="error">
          {app.tPending('learn:WEB-01.dev_email_error')}
        </Text>
      ) : null}
      <TextInput value={name} onChangeText={setName} placeholder={app.tPending('learn:WEB-01.dev_name')} placeholderTextColor={theme.colors.inkMuted} accessibilityLabel={app.tPending('learn:WEB-01.dev_name')} style={input} testID="dev-name" />
      <Button label={app.tPending('learn:WEB-01.dev_submit')} disabled={!email.includes('@')} onPress={submitDev} fullWidth testID="dev-submit" />
      <Button variant="ghost" size="sm" label={t('ui:common.back')} onPress={() => setDevOpen(false)} fullWidth />
    </View>
  );
  const actions = devOpen ? (
    devForm
  ) : (
    <>
      {showGoogle ? <GoogleButton loading={busy} disabled={busy} onPress={google} platform={app.deps.platform} testID="google-button" /> : null}
      {appleAuth && apple ? <AppleButton loading={busy} disabled={busy} onPress={() => void run(() => app.continueWithApple())} testID="apple-button" /> : null}
      <Button variant="secondary" label={soft ? t('auth:AUTH-01.later') : t('auth:AUTH-02.back')} onPress={() => void later()} fullWidth testID="auth-later" />
      <TrustLine />
      <Text variant="caption" tone="muted" align="center">
        {t('auth:AUTH-01.legal_footer')}
      </Text>
    </>
  );
  const body = (
    <>
      <View style={styles.center}>
        <Illustration name={soft ? 'cat-plant' : 'cat-shield-key'} decorative width={soft ? 150 : 180} height={soft ? 130 : 150} />
        <Text variant={soft ? 'title' : 'display'} heading align="center">
          {title}
        </Text>
        <Text variant="body" tone="muted" align="center">
          {line}
        </Text>
      </View>
      {soft && (streak?.current || lessons) ? (
        <View style={styles.tiles}>
          <Chip kind="status" tone="streak" icon="Plant" label={t('auth:AUTH-01.stat_tiles.1', { n: streak?.current ?? 0 })} />
          <Chip kind="status" tone="sunken" icon="BookBookmark" label={t('auth:AUTH-01.stat_tiles.2', { n: lessons })} />
        </View>
      ) : null}
      {busy ? (
        <Text variant="caption" tone="muted" align="center" testID="auth-busy">
          {t('auth:AUTH-04.signing_in')}
        </Text>
      ) : null}
      {outcome?.status === 'cancelled' ? (
        <Text variant="caption" tone="muted" align="center">
          {t('auth:AUTH-01.cancelled_line')}
        </Text>
      ) : null}
      {outcome?.status === 'error' ? (
        <Text variant="caption" tone="error" align="center" testID="auth-error">
          {app.deps.network.isOnline() ? t('learn:LES-11.error') : t('auth:AUTH-01.offline_line')}
        </Text>
      ) : null}
    </>
  );

  if (soft) {
    // AUTH-01 is a bottom sheet over the screen that asked (LES-08, Home, Me): this route is a
    // transparent modal, so the scrim shows that screen underneath.
    return (
      <View style={[styles.scrimRoot, { backgroundColor: theme.colors.scrim }]} testID="AUTH-01">
        <Pressable style={styles.fill} accessibilityRole="button" accessibilityLabel={t('ui:common.close')} onPress={() => void later()} />
        <View style={[styles.sheet, { backgroundColor: theme.colors.surface, paddingBottom: Math.max(insets.bottom, 16) }]}>
          <View style={[styles.grabber, { backgroundColor: theme.colors.line }]} />
          <ScrollView contentContainerStyle={styles.sheetBody} keyboardShouldPersistTaps="handled">
            {body}
            {actions}
          </ScrollView>
        </View>
      </View>
    );
  }

  return (
    <Screen testID="AUTH-02" footer={actions}>
      {body}
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', gap: 10 },
  tiles: { flexDirection: 'row', gap: 8, justifyContent: 'center', flexWrap: 'wrap' },
  form: { gap: 10 },
  scrimRoot: { flex: 1, justifyContent: 'flex-end' },
  fill: { flex: 1 },
  sheet: { borderTopLeftRadius: 28, borderTopRightRadius: 28, maxHeight: '92%' },
  grabber: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, marginTop: 8 },
  sheetBody: { padding: 20, gap: 14 },
  input: { minHeight: 52, paddingHorizontal: 16, fontSize: 18 },
});
