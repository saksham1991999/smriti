import { ApiError } from '@smriti/api-client';
import { careLeft, careUsed, derivePetState, petRoomState, PET_ROOM_MOOD, type PetCareAction } from '@smriti/app-core';
import { useAppStore } from '@smriti/app-core/react';
import type { MessageKey } from '@smriti/i18n';
import type { IconName } from '@smriti/tokens/ui';
import { Button, Icon, Meter, PetView, PlantView, PressableScale, Spinner, Text, TopBar, useTheme } from '@smriti/ui-native';
import { useQuery } from '@tanstack/react-query';
import { Redirect, router, type Href } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useOnline } from '../src/features/guardian/ui';
import { useExperience } from '../src/features/little/experience';
import { careForPet, useGame, useGameRefresh } from '../src/features/pet/game';
import { backToMe, GameLoading, SavedCopyBanner } from '../src/features/pet/ui';
import { Reviews } from '../src/services/reviews';
import { useApp, useQueryScope, useT } from '../src/services/context';
import { useHaptics } from '../src/ui/hooks';
import { Screen } from '../src/ui/Screen';

const CARE: { action: PetCareAction; icon: IconName }[] = [
  { action: 'pet', icon: 'Smiley' },
  { action: 'play', icon: 'Star' },
  { action: 'treat', icon: 'Gift' },
];

/**
 * ME-04 pet room on `GET /v1/pet`: how the buddy is, three care actions with today's caps, and
 * [Study together]. Caps come from config and the server; offline shows the saved state with
 * care turned off. The buddy art is the bundled Agnes stills (PetView, PlantView).
 */
export default function PetRoom() {
  const app = useApp();
  const t = useT();
  const theme = useTheme();
  const online = useOnline();
  const exp = useExperience();
  const scope = useQueryScope();
  const haptics = useHaptics();
  const q = useGame('pet');
  const refresh = useGameRefresh();
  const localPet = useAppStore((s) => s.pet);
  const plant = useAppStore((s) => s.plant);
  const due = useQuery({
    queryKey: ['pet', 'due', scope],
    queryFn: async () => (await new Reviews(app).queue()).cards.length,
  });
  const [busy, setBusy] = useState<PetCareAction | null>(null);
  const [capLine, setCapLine] = useState(false);
  const [line, setLine] = useState<string | null>(null);
  const viewed = useRef(false);
  const pet = q.data?.data.pet ?? null;

  useEffect(() => {
    if (viewed.current || !pet) return;
    viewed.current = true;
    app.track('pet_room_viewed', { pet_state: pet.state });
  }, [app, pet]);

  if (!q.data) return <GameLoading testID="ME-04" title={t('me_money:WEB-09.pet_room')} failed={q.isError} onRetry={() => void q.refetch()} />;
  const shown = pet ?? localPet;
  // No buddy on this profile yet (a deep link before onboarding): Me has no pet row either.
  if (!shown) return <Redirect href="/me" />;

  // Under-10s never see a pet below sleepy (DESIGN.md §6.3, gentle mode).
  const state = exp.gentle ? petRoomState(derivePetState({ mood: shown.mood, energy: shown.energy }, { under10: true })) : petRoomState(shown.state);
  const stateWord = t(`me_money:ME-04.state_${state}` as MessageKey);
  const left = careLeft(careUsed(q.data.data.care_today), {
    moodCap: app.flags.get('game.pet.care_mood_cap_per_day'),
    petGain: app.flags.get('game.pet.pet_mood_gain'),
    plays: app.flags.get('game.pet.plays_per_day'),
    treats: app.flags.get('game.pet.treats_per_day'),
  });
  const treats = q.data.data.treats_held;
  const canCare = online && !q.data.cached && pet !== null;
  const reviews = due.data ?? 0;
  const petLine = capLine
    ? t('me_money:ME-04.pet_line_care_cap')
    : exp.gentle && state === 'sleepy'
      ? t('me_money:ME-04.little_learner_pet_line_under_10_sleepy')
      : t(`me_money:ME-04.pet_line_${state}` as MessageKey);

  const care = async (action: PetCareAction) => {
    if (action === 'treat' && treats <= 0) {
      if (exp.gems) router.push('/shop' as Href);
      return;
    }
    setBusy(action);
    setLine(null);
    try {
      await careForPet(app, action);
      haptics.tap();
      app.track('pet_care_action', { action, pet_state_before: shown.state });
      if (left[action] - 1 <= 0) setCapLine(true);
      refresh();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'care_limit_reached') setCapLine(true);
      else setLine(t('auth:AUTH-27.failed'));
    } finally {
      setBusy(null);
    }
  };

  const label = (action: PetCareAction) => (action === 'pet' ? t('me_money:ME-04.care_pet') : action === 'play' ? t('me_money:ME-04.care_play') : t('me_money:ME-04.care_treat', { n: treats }));
  const caption = (action: PetCareAction) => {
    if (action === 'treat' && treats <= 0) return exp.gems ? t('me_money:ME-04.no_treats') : null;
    return left[action] <= 0 ? t('me_money:ME-04.care_done') : t('me_money:WEB-09.care_left', { n: left[action] });
  };

  return (
    <Screen
      testID="ME-04"
      footer={
        <View style={styles.footer}>
          <Button label={t('me_money:ME-04.study_together')} onPress={() => router.push((reviews > 0 ? '/review' : '/learn') as Href)} fullWidth testID="study-together" />
          {reviews > 0 ? (
            <Text variant="caption" tone="muted" align="center">
              {t('me_money:ME-04.caption_reviews', { n: reviews })}
            </Text>
          ) : null}
        </View>
      }
    >
      <TopBar title={t('me_money:ME-04.title', { pet: shown.name })} onBack={backToMe} />
      <SavedCopyBanner cached={q.data} />

      <View style={[styles.scene, { backgroundColor: theme.colors.primaryTint, borderRadius: theme.radius.cardLarge }]} testID="pet-scene">
        <View style={[styles.bubble, { backgroundColor: theme.colors.surface }]} accessible accessibilityLiveRegion="polite" accessibilityLabel={`${shown.name}: ${petLine}`}>
          <Text variant="label" testID="pet-line">
            {petLine}
          </Text>
        </View>
        <PetView species={shown.species} mood={PET_ROOM_MOOD[state]} under10={exp.gentle} size={200} alt={`${shown.name}: ${stateWord}`} testID="pet-view" />
        {plant ? <PlantView stage={plant.stage} health={plant.health} size={72} decorative style={styles.plant} /> : null}
      </View>

      {exp.gentle ? (
        // Under-10s read the meters as words, with no bar (ME-04 states).
        <View style={styles.words}>
          <Text variant="label">{t('me_money:ME-04.mood', { state: stateWord })}</Text>
        </View>
      ) : (
        <View style={styles.meters}>
          <Meter kind="mood" label={t('me_money:ME-04.mood.1')} stateWord={stateWord} value={shown.mood} testID="meter-mood" />
          <Meter kind="energy" label={t('me_money:ME-04.energy')} stateWord={String(Math.round(shown.energy))} value={shown.energy} testID="meter-energy" />
        </View>
      )}

      {/* Buttons share one row (equal heights, labels may wrap in Hindi); captions share the next. */}
      <View style={styles.care}>
        <View style={styles.careRow} testID="care-row">
          {CARE.map(({ action, icon }) => {
            const noTreat = action === 'treat' && treats <= 0;
            const off = !canCare || (left[action] <= 0 && !noTreat) || busy !== null || (noTreat && !exp.gems);
            const fg = off ? theme.colors.inkMuted : theme.colors.ink;
            const cap = caption(action);
            return (
              <PressableScale
                key={action}
                onPress={() => void care(action)}
                disabled={off}
                accessibilityRole="button"
                accessibilityLabel={`${label(action)}${cap ? `, ${cap}` : ''}`}
                accessibilityState={{ busy: busy === action }}
                style={[
                  styles.careButton,
                  {
                    borderRadius: theme.radius.md,
                    backgroundColor: off ? theme.colors.surfaceSunken : theme.colors.surface,
                    borderColor: theme.colors.line,
                  },
                ]}
                pressedStyle={{ backgroundColor: theme.colors.surfaceSunken }}
                testID={`care-${action}`}
              >
                {busy === action ? <Spinner color={fg} /> : <Icon name={icon} tint={fg} />}
                <Text variant="label" align="center" style={{ color: fg }}>
                  {label(action)}
                </Text>
              </PressableScale>
            );
          })}
        </View>
        <View style={styles.careRow} importantForAccessibility="no-hide-descendants">
          {CARE.map(({ action }) => (
            <Text key={action} variant="caption" tone="muted" align="center" style={styles.careCaption}>
              {caption(action) ?? ''}
            </Text>
          ))}
        </View>
      </View>
      {line ? (
        <View accessibilityLiveRegion="assertive">
          <Text variant="body" tone="error" align="center" testID="pet-error">
            {line}
          </Text>
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  footer: { gap: 6 },
  scene: {
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 16,
    gap: 12,
  },
  bubble: {
    alignSelf: 'flex-start',
    maxWidth: '85%',
    borderRadius: 18,
    borderBottomLeftRadius: 6,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  plant: { alignSelf: 'flex-end', marginTop: -56 },
  words: { gap: 4 },
  meters: { gap: 12 },
  care: { gap: 6 },
  careRow: { flexDirection: 'row', gap: 8, alignItems: 'stretch' },
  careButton: {
    flex: 1,
    minHeight: 72,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 10,
    borderWidth: 1.5,
  },
  careCaption: { flex: 1 },
});
