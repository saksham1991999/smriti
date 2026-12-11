import { useAppStore } from '@smriti/app-core/react';
import { AuthError } from '@smriti/app-core';
import { Button, ChoiceChips, Dialog, IconButton, SettingsGroup, SettingsRow, Text } from '@smriti/ui-native';
import Constants from 'expo-constants';
import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useApp, useT, useUiState } from '../src/services/context';
import { profileSettings } from '../src/services/app';
import { Screen } from '../src/ui/Screen';
import { AccountRows } from '../src/features/guardian/AccountRows';

/** SET-01 with SET-06 (language), SET-07 (appearance), SET-08 (haptics), SET-11 (privacy) inline, and AUTH-12 (sign out). */
export default function Settings() {
  const app = useApp();
  const t = useT();
  const locale = useUiState((s) => s.locale);
  const theme = useUiState((s) => s.themePref);
  const haptics = useUiState((s) => s.haptics);
  const sounds = useUiState((s) => s.sounds);
  const analyticsSince = useUiState((s) => s.analyticsSince);
  const signedIn = useAppStore((s) => s.session.status === 'signed_in');
  const pet = useAppStore((s) => s.pet);
  const profile = useAppStore((s) => s.profile);
  const analyticsOn = profileSettings(profile)['analytics_opt_out'] !== true;
  const [askOut, setAskOut] = useState(false);
  const [signOutError, setSignOutError] = useState<'pending' | 'generic' | null>(null);
  const [unsaved, setUnsaved] = useState<{ lessons: number; reviews: number } | null>(null);
  const version = Constants.expoConfig?.version ?? '0.0.0';
  const band = app.ageBand();

  // AUTH-12: sign-out wipes the profile, so unsent lessons and reviews are sent first and the
  // learner decides about any that remain.
  const signOut = async (anyway = false) => {
    setAskOut(false);
    setUnsaved(null);
    try {
      if (!anyway) {
        await app.syncNow().catch(() => undefined);
        const left = await app.unsynced();
        if (left.total > 0) {
          setUnsaved({ lessons: left.lessons, reviews: left.reviews });
          return;
        }
      }
      await app.signOut();
      router.replace('/' as Href);
    } catch (error) {
      setSignOutError(error instanceof AuthError && error.message === 'merge in progress' ? 'pending' : 'generic');
    }
  };

  return (
    <Screen testID="SET-01">
      {signOutError ? <Text tone="error">{t(signOutError === 'pending' ? 'auth:AUTH-08.pending_line' : 'learn:WEB-01.load_error')}</Text> : null}
      <View style={styles.top}>
        <IconButton icon="CaretLeft" label={t('ui:common.back')} onPress={() => (router.canGoBack() ? router.back() : router.replace('/me' as Href))} testID="settings-back" />
        <Text variant="title" heading>
          {t('me_money:SET-01.title')}
        </Text>
      </View>

      <SettingsGroup>
        <SettingsRow title={t('me_money:SET-01.notifications')} icon="Bell" onPress={() => router.push('/notification-settings' as Href)} testID="set-notifications" />
      </SettingsGroup>

      <SettingsGroup title={t('me_money:SET-06.title')}>
        <View style={styles.pad}>
          <ChoiceChips
            label={t('me_money:SET-06.app_language')}
            options={[
              { value: 'en', label: app.languageName('en') },
              { value: 'hi', label: app.languageName('hi') },
            ]}
            value={[locale]}
            onChange={(v) => {
              const next = v[0];
              if (next === 'en' || next === 'hi') void app.setLocale(next);
            }}
            testID="set-language"
          />
          <Text variant="caption" tone="muted">
            {t('me_money:SET-06.app_caption', { pet: pet?.name ?? '' })}
          </Text>
        </View>
      </SettingsGroup>

      <SettingsGroup title={t('me_money:SET-07.title')}>
        <View style={styles.pad}>
          <ChoiceChips
            label={t('me_money:SET-07.title')}
            hideLabel
            options={[
              { value: 'system', label: t('me_money:SET-07.system') },
              { value: 'light', label: t('me_money:SET-07.light') },
              { value: 'dark', label: t('me_money:SET-07.dark') },
            ]}
            value={[theme]}
            onChange={(v) => {
              const next = v[0];
              if (next === 'system' || next === 'light' || next === 'dark') void app.savePrefs({ themePref: next });
            }}
            testID="set-theme"
          />
        </View>
      </SettingsGroup>

      <SettingsGroup title={t('me_money:SET-08.title')}>
        <SettingsRow title={t('me_money:SET-08.sounds')} icon="SpeakerHigh" trailing="switch" checked={sounds} onCheckedChange={(v) => void app.savePrefs({ sounds: v })} testID="set-sounds" />
        <SettingsRow title={t('me_money:SET-08.haptics')} icon="Sparkle" trailing="switch" checked={haptics} onCheckedChange={(v) => void app.savePrefs({ haptics: v })} testID="set-haptics" />
      </SettingsGroup>

      {/* SET-11: adults choose product analytics (the synced opt-out); minors never see the
          switch, only the line about what is collected (the web pattern). */}
      {band !== null ? (
        <SettingsGroup title={t('me_money:SET-11.title')}>
          {band === '18p' ? (
            <View style={styles.pad}>
              <SettingsRow
                title={t('me_money:SET-11.analytics', { brand: app.appName() })}
                icon="TrendUp"
                trailing="switch"
                checked={analyticsOn}
                onCheckedChange={(v) => void app.setAnalyticsOptIn(v)}
                testID="set-analytics"
              />
              <Text variant="caption" tone="muted">
                {t('me_money:SET-11.analytics_caption')}
              </Text>
              <Text variant="caption" tone="muted" testID="set-analytics-status">
                {analyticsOn && analyticsSince ? t('me_money:SET-11.status_on', { date: day(analyticsSince, locale) }) : t('me_money:SET-11.status_off')}
              </Text>
            </View>
          ) : (
            <View style={styles.pad}>
              <Text variant="caption" tone="muted" testID="set-analytics-minor">
                {t('me_money:SET-11.minor_line')}
              </Text>
            </View>
          )}
        </SettingsGroup>
      ) : null}

      <AccountRows />
      {signedIn ? (
        <SettingsGroup>
          <SettingsRow title={t('auth:AUTH-12.sign_out')} icon="SignOut" trailing="none" destructive onPress={() => setAskOut(true)} testID="set-sign-out" />
        </SettingsGroup>
      ) : (
        <Button variant="secondary" label={t('me_money:SET-01.guest_button')} onPress={() => router.push({ pathname: '/sign-in', params: { mode: 'soft', reason: 'save_progress' } })} fullWidth />
      )}

      <Text variant="caption" tone="muted" align="center">
        {t('me_money:SET-01.footer.1', { app: app.appName(), version, build: app.deps.variant.id })}
      </Text>

      <Dialog
        open={askOut}
        onOpenChange={setAskOut}
        title={t('auth:AUTH-12.title', { app_name: app.appName() })}
        description={t('auth:AUTH-12.body')}
        confirm={{ label: t('auth:AUTH-12.sign_out'), onPress: () => void signOut(), destructive: true }}
        cancel={{ label: t('ui:common.back'), onPress: () => setAskOut(false) }}
        testID="AUTH-12"
      />
      <Dialog
        open={unsaved !== null}
        onOpenChange={(o) => !o && setUnsaved(null)}
        title={t('auth:AUTH-12.title', { app_name: app.appName() })}
        description={t('auth:AUTH-12.unsynced_counts', { n: unsaved?.lessons ?? 0, m: unsaved?.reviews ?? 0 })}
        confirm={{ label: t('auth:AUTH-12.sign_out_anyway'), onPress: () => void signOut(true), destructive: true }}
        cancel={{ label: t('auth:AUTH-12.stay_signed_in'), onPress: () => setUnsaved(null) }}
        testID="AUTH-12-unsynced"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pad: { padding: 12, gap: 8 },
});

/** A local date for the SET-11 "On since" line, in the app's language. */
function day(iso: string, locale: 'en' | 'hi'): string {
  try {
    return new Intl.DateTimeFormat(locale === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}
