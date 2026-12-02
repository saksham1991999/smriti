import { useAppStore } from '@smriti/app-core/react';
import { Button, DayDots, PetAvatar, PlantView, Text } from '@smriti/ui-native';
import { router, type Href } from 'expo-router';
import { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';

import { revivalFor } from '../src/features/pet/game';
import { useApp, useT } from '../src/services/context';
import { BackHeader, Screen, Stack } from '../src/ui/Screen';

/**
 * ME-08, the revival screen: a droopy, dry, wilted or resting plant perks up with study days
 * (app-core's plant rules, via `revivalFor`). Wilted and resting run the revival quest as day
 * dots; [Start] opens Learn for today's lesson, [Later] goes back. When the plant revived while
 * the screen was open, the complete state takes over.
 */
export default function Revival() {
  const app = useApp();
  const t = useT();
  const plant = useAppStore((s) => s.plant);
  const pet = useAppStore((s) => s.pet);
  const todayDone = useAppStore((s) => s.streak?.today_qualified === true);
  const rev = revivalFor(plant, app.flags);
  const tracked = useRef(false);
  useEffect(() => {
    // The catalogue's event only knows the two quest kinds; droopy and dry are not a quest.
    if (!rev?.quest || tracked.current) return;
    tracked.current = true;
    app.track('revival_quest_started', { kind: rev.kind === 'dormant' ? 'dormant' : 'wilted', day: rev.done + 1 });
  }, [app, rev]);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/me' as Href));

  if (!rev) {
    return (
      <Screen testID="ME-08">
        <BackHeader title={t('me_money:ME-08.complete_title')} backLabel={t('ui:common.back')} onBack={back} />
        <Stack gap={16} style={styles.centre}>
          <PlantView stage={plant?.stage ?? 'tree'} health="thriving" size={120} decorative />
          <Text variant="title" heading align="center" testID="revival-complete">
            {t('me_money:ME-08.complete_title')}
          </Text>
        </Stack>
      </Screen>
    );
  }

  const resting = rev.kind === 'dormant';
  const title = t(resting ? 'me_money:ME-08.title_resting' : 'me_money:ME-08.title_wilted');
  const dots = rev.quest
    ? Array.from({ length: rev.days }, (_, i) => ({ label: String(i + 1), state: i < rev.done ? ('done' as const) : i === rev.done ? ('today' as const) : ('todo' as const) }))
    : [];

  return (
    <Screen
      testID="ME-08"
      footer={
        <View style={styles.gap}>
          {todayDone ? null : <Button label={t('me_money:ME-08.start')} onPress={() => router.replace('/learn' as Href)} testID="revival-start" />}
          <Button variant="ghost" label={t('me_money:ME-08.later')} onPress={back} testID="revival-later" />
        </View>
      }
    >
      <BackHeader title={title} backLabel={t('ui:common.back')} onBack={back} />
      <Stack gap={16}>
        <View style={styles.centre}>
          <Stack row gap={16} style={styles.centre}>
            {pet ? <PetAvatar species={pet.species} size={72} /> : null}
            <PlantView stage={plant?.stage ?? 'seed'} health={plant?.health ?? 'thriving'} size={96} decorative />
          </Stack>
        </View>
        <Text variant="title" heading>
          {title}
        </Text>
        <Text variant="body">{t('me_money:ME-08.body', { days: rev.days, pet: pet?.name ?? '' })}</Text>
        {rev.quest ? <DayDots label={t('me_money:ME-08.progress', { x: rev.done, y: rev.days })} days={dots} testID="revival-dots" /> : null}
        <Text variant="caption">{t('me_money:ME-08.what_counts')}</Text>
        <Text variant="caption" tone="muted">
          {t('me_money:ME-08.rescue_note')}
        </Text>
        {todayDone ? (
          <Text variant="label" testID="revival-done-today">
            {t('me_money:ME-08.done_today')}
          </Text>
        ) : null}
      </Stack>
    </Screen>
  );
}

const styles = StyleSheet.create({
  centre: { alignItems: 'center' },
  gap: { gap: 8 },
});
