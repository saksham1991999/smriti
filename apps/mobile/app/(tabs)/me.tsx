import { petRoomState, planManagedIn, saveStateOf } from '@smriti/app-core';
import { useAppStore } from '@smriti/app-core/react';
import { Card, Chip, GoogleButton, PetAvatar, PlantView, SaveStateChip, SettingsGroup, SettingsRow, StatTile, Text, TrustLine, useTheme } from '@smriti/ui-native';
import { useQuery } from '@tanstack/react-query';
import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { Linking, Platform, StyleSheet, View } from 'react-native';

import type { MessageKey } from '@smriti/i18n';

import { useExperience } from '../../src/features/little/experience';
import { useApp, useT, useUiState } from '../../src/services/context';
import { BuddyLine } from '../../src/ui/Onboarding';
import { Screen } from '../../src/ui/Screen';

/** ME-01: who you are, what you have done, Pro, and the way to Settings. */
export default function Me() {
  const app = useApp();
  const t = useT();
  const theme = useTheme();
  const pet = useAppStore((s) => s.pet);
  const plant = useAppStore((s) => s.plant);
  const streak = useAppStore((s) => s.streak);
  const wallet = useAppStore((s) => s.wallet);
  const profile = useAppStore((s) => s.profile);
  const entitlement = useAppStore((s) => s.entitlement);
  const syncStatus = useAppStore((s) => s.syncStatus);
  const signedIn = useAppStore((s) => s.session.status === 'signed_in');
  const lessons = useUiState((s) => s.lessonsCompleted);
  const pro = entitlement?.plan === 'pro';
  const little = app.isLittleLearner();
  const exp = useExperience();
  const goSignIn = () => router.push({ pathname: '/sign-in', params: { mode: 'soft', reason: 'save_progress' } });
  // AUTH-33 says where progress is saved: the email for Google or email sign-in, "your Apple account"
  // for Apple (a private relay address is never shown), a provider line when the token has no email.
  const userId = useAppStore((s) => s.session.userId);
  const linked = useQuery({ queryKey: ['account', 'linked', userId], enabled: signedIn, queryFn: () => app.linkedAccount() });
  const account = linked.data ?? { provider: 'none' as const, email: null };
  const managed = signedIn && exp.signIn === 'parent';
  const saveState = signedIn ? saveStateOf(syncStatus) : 'guest';
  const saved = saveState === 'saved';
  // PAY-12 [Restore purchases] and SET-02 [Manage Pro]: the store keeps the subscription, the server
  // decides Pro (`/v1/sync/state`), so a restore ends with a pull of the server's state.
  const [restore, setRestore] = useState<'idle' | 'checking' | 'restored' | 'nothing' | 'error'>('idle');
  const managedIn = planManagedIn(entitlement);
  const storePlan = pro && (managedIn === 'play' || managedIn === 'app_store');
  const store = Platform.OS === 'ios' ? t('auth:AUTH-14.store_names.2') : t('auth:AUTH-14.store_names.1');
  // Free students see the paywall; a store plan opens its store page; other Pro students have no action.
  const proCardAction = !pro ? () => router.push({ pathname: '/paywall', params: { from: 'me_card' } }) : storePlan ? () => void manage() : undefined;
  const runRestore = async () => {
    setRestore('checking');
    try {
      const userId = app.store.getState().session.userId;
      if (userId) await app.billing.identify(userId);
      const r = await app.billing.restore();
      await app.syncNow();
      setRestore(r.restored || app.isPro() ? 'restored' : 'nothing');
    } catch {
      setRestore('error');
    }
  };
  const manage = async () => {
    setRestore('idle');
    await Linking.openURL(app.billing.manageUrl()).catch(() => setRestore('error'));
  };

  return (
    <Screen testID="ME-01" edges="top">
      <View style={styles.header}>
        {pet ? <PetAvatar species={pet.species} size={56} /> : null}
        <View style={styles.grow}>
          <Text variant="title" heading>
            {signedIn ? (profile?.display_name ?? t('me_money:ME-01.title')) : t('me_money:ME-01.guest_name')}
          </Text>
          {saved && !managed && account.provider !== 'apple' && !account.email ? (
            <View accessibilityLiveRegion="polite" style={styles.chip}>
              <Chip tone="success" icon="CloudCheck" label={t((account.provider === 'google' ? 'auth:AUTH-33.saved_google' : 'auth:AUTH-33.saved_account') as MessageKey)} testID="save-state" />
            </View>
          ) : (
            <SaveStateChip state={saveState} managed={managed} provider={account.provider === 'apple' ? 'apple' : 'google'} {...(account.email ? { email: account.email } : {})} {...(!signedIn && !little ? { onPress: goSignIn } : {})} testID="save-state" />
          )}
        </View>
      </View>

      {!signedIn && !little ? (
        <Card tone="tint" testID="guest-card">
          <View style={styles.gap}>
            <Text variant="heading">{t('me_money:ME-01.guest_card_title')}</Text>
            <Text variant="body" tone="muted">
              {t('me_money:ME-01.guest_card_body', { pet: pet?.name ?? '' })}
            </Text>
            <GoogleButton onPress={goSignIn} platform={app.deps.platform} testID="me-google" />
            <TrustLine />
          </View>
        </Card>
      ) : null}

      <View style={styles.tiles}>
        <StatTile style={styles.tile} icon="Plant" value={String(streak?.current ?? 0)} label={t('me_money:ME-01.stat_streak')} testID="me-streak" />
        <StatTile style={styles.tile} icon="Lightning" value={String(wallet?.xp_total ?? 0)} label={t('me_money:ME-01.stat_xp')} testID="me-xp" />
        <StatTile style={styles.tile} icon="BookBookmark" value={String(lessons)} label={t('me_money:ME-01.stat_lessons')} testID="me-lessons" />
      </View>

      {/* A thriving plant is information, not a control: a flat streakTint panel with no border or
          shadow. One that needs water (ME-08) opens the revival screen. */}
      {plant && plant.health !== 'thriving' ? (
        <Card
          tone="tint"
          onPress={() => router.push('/revival' as Href)}
          accessibilityLabel={t('me_money:ME-01.plant_card')}
          testID="plant-card"
        >
          <View style={styles.row}>
            <PlantView stage={plant.stage} health={plant.health} size={64} decorative />
            <Text variant="heading" style={styles.grow}>
              {t('me_money:ME-01.plant_card')}
            </Text>
          </View>
        </Card>
      ) : (
        <View testID="plant-card" style={[styles.row, styles.plant, { backgroundColor: theme.colors.streakTint, borderRadius: theme.radius.card }]}>
          <PlantView stage={plant?.stage ?? 'seed'} health={plant?.health ?? 'thriving'} size={64} decorative />
          <Text variant="heading" style={styles.grow}>
            {t('me_money:ME-01.plant_card')}
          </Text>
        </View>
      )}

      {!little ? (
        <Card tone={pro ? 'surface' : 'tint'} outlined onPress={proCardAction} accessibilityLabel={pro ? t('me_money:ME-01.pro_card_pro.1') : t('me_money:ME-01.pro_card_eligible')} testID="pro-card">
          <Text variant="heading">{pro ? t('me_money:ME-01.pro_card_pro.1') : t('me_money:ME-01.pro_card_eligible')}</Text>
        </Card>
      ) : null}

      {!little && signedIn && Platform.OS !== 'web' ? (
        <View style={styles.gap} accessibilityLiveRegion="polite">
          <SettingsGroup>
            {storePlan ? <SettingsRow title={t('me_money:SET-02.manage_pro')} icon="CreditCard" onPress={() => void manage()} testID="me-manage-pro" /> : null}
            <SettingsRow title={t('me_money:PAY-12.restore')} icon="ArrowCounterClockwise" disabled={restore === 'checking'} onPress={() => void runRestore()} testID="me-restore" />
          </SettingsGroup>
          {restore !== 'idle' ? (
            <Text variant="caption" tone={restore === 'error' ? 'error' : 'muted'} align="center" testID="me-restore-line">
              {restore === 'checking' ? t('me_money:PAY-14.checking', { store }) : restore === 'restored' ? t('me_money:PAY-14.restored') : restore === 'nothing' ? t('me_money:PAY-14.nothing', { store }) : t('me_money:PAY-14.error')}
            </Text>
          ) : null}
        </View>
      ) : null}

      <SettingsGroup title={t('me_money:ME-01.learning_group')}>
        {pet ? <SettingsRow title={t('me_money:ME-01.pet_card_cta', { pet: pet.name })} icon="Smiley" value={t(`me_money:ME-04.state_${petRoomState(pet.state)}` as MessageKey)} onPress={() => router.push('/pet' as Href)} testID="me-pet" /> : null}
        <SettingsRow title={t('me_money:WEB-09.quests_row')} icon="Target" onPress={() => router.push('/quests' as Href)} testID="me-quests" />
        {exp.gems ? <SettingsRow title={t('me_money:WEB-09.shop_row')} icon="Diamond" value={t('me_money:ME-17.balance', { n: wallet?.gems ?? 0 })} onPress={() => router.push('/shop' as Href)} testID="me-shop" /> : null}
        <SettingsRow title={t('me_money:ME-01.my_memory')} icon="Brain" onPress={() => router.push('/memory' as Href)} testID="me-memory" />
        {signedIn ? <SettingsRow title={t('me_money:ME-23.title')} icon="BookBookmark" onPress={() => router.push('/exports' as Href)} testID="me-exports" /> : null}
        {signedIn ? <SettingsRow title={t('auth:AUTH-25.title')} icon="UsersThree" onPress={() => router.push('/profile-picker' as Href)} testID="me-profiles" /> : null}
        <SettingsRow title={little ? t('me_money:ME-01.for_grown_ups_little_learner') : t('me_money:SET-01.title')} icon="Gear" onPress={() => router.push('/settings' as Href)} testID="me-settings" />
      </SettingsGroup>

      {!signedIn && pet ? <BuddyLine text={t('me_money:ME-01.pet_line_guest')} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  grow: { flex: 1, gap: 6, alignItems: 'flex-start' },
  chip: { alignSelf: 'flex-start' },
  gap: { gap: 10 },
  tiles: { flexDirection: 'row', gap: 8 },
  tile: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  plant: { padding: 16 },
});
