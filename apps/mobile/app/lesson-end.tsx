import { useAppStore } from '@smriti/app-core/react';
import { Button, Card, Chip, Illustration, PlantView, StatTile, Text } from '@smriti/ui-native';
import { Redirect, router, type Href } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { useApp, useT, useUiState } from '../src/services/context';
import { BuddyLine } from '../src/ui/Onboarding';
import { minutesOf, useOnline } from '../src/ui/hooks';
import { Screen } from '../src/ui/Screen';

/**
 * LES-08: lesson complete. Streak, plant and XP come from the optimistic Home header that
 * `app.completeLesson` set; the server replaces them on the next sync. The one extra prompt
 * (R15) opens after Continue: the soft login sheet (AUTH-01) or the upsell (PAY-01).
 */
export default function LessonEnd() {
  const app = useApp();
  const t = useT();
  const end = useUiState((s) => s.lessonEnd);
  const streak = useAppStore((s) => s.streak);
  const plant = useAppStore((s) => s.plant);
  const online = useOnline();
  if (!end) return <Redirect href={'/learn' as Href} />;
  const little = app.isLittleLearner();
  const onboarding = end.mode === 'onboarding';
  const s = end.summary;
  const petLine = t(`learn:LES-08.pet_lines_rotate.${((app.ui.getState().lessonsCompleted % 3) + 1) as 1 | 2 | 3}`);
  const next = () => {
    if (end.extra === 'soft_login') router.push({ pathname: '/sign-in', params: { mode: 'soft', reason: 'lesson_3', from: 'lesson_end' } });
    else if (end.nextBiteId && !onboarding) router.replace({ pathname: '/lesson/[topicId]', params: { topicId: end.topicId, bite: end.nextBiteId, mode: end.mode } });
    else router.replace('/learn' as Href);
  };
  const stars = s.total > 0 ? Math.max(1, Math.round((s.correct / s.total) * 3)) : 3;
  return (
    <Screen
      testID="LES-08"
      footer={
        <>
          <Button label={little ? t('learn:LES-08.little_learner_next') : t('learn:LES-08.continue')} onPress={next} fullWidth testID="lesson-end-continue" />
          {!little && app.flags.get('feature.feynman') === true && end.mode !== 'onboarding' ? (
            <Button variant="ghost" icon="ChatCircleText" label={t('learn:LES-08.explain_back')} onPress={() => router.push(`/teach/${end.topicId}` as Href)} fullWidth testID="lesson-end-teach" />
          ) : null}
          {end.nextBiteTitle ? (
            <Text variant="caption" tone="muted" align="center">
              {t('learn:LES-08.next_caption.1', { bite_title: end.nextBiteTitle })}
            </Text>
          ) : null}
          {end.extra === 'grown_up' ? (
            <Button variant="ghost" icon="Lock" label={t('learn:LES-08.little_learner_save_stars_row')} onPress={() => router.push('/grown-ups' as Href)} fullWidth testID="lesson-end-grown-up" />
          ) : null}
          {end.extra === 'upsell' ? (
            <Card outlined testID="lesson-end-upsell">
              <Text variant="body">{t('me_money:PAY-19.lesson_complete_not_eligible')}</Text>
              <Button variant="secondary" label={t('me_money:PAY-19.see_pro')} onPress={() => router.push({ pathname: '/paywall', params: { from: 'lesson_end' } })} fullWidth testID="lesson-end-upsell-see-pro" />
            </Card>
          ) : null}
        </>
      }
    >
      <View style={styles.center}>
        <Illustration name="scene-lesson-complete" decorative width={220} height={160} />
        <Text variant="display" heading align="center">
          {little ? t('learn:LES-08.little_learner_title', { n: stars }) : t('learn:LES-08.title')}
        </Text>
        <Text variant="body" tone="muted" align="center">
          {t('learn:LES-08.topic_learned', { topic_title: end.topicTitle })}
        </Text>
      </View>
      <View style={styles.tiles}>
        <StatTile style={styles.tile} icon="Lightning" tint value={`+${s.xp}`} label={t('learn:LES-08.stat_labels.1')} testID="end-xp" />
        {s.accuracy !== null ? <StatTile style={styles.tile} icon="CheckCircle" value={`${Math.round(s.accuracy * 100)}%`} label={t('learn:LES-08.stat_labels.2')} testID="end-accuracy" /> : null}
        <StatTile style={styles.tile} icon="Timer" value={app.t('learn:WEB-01.minutes', { n: minutesOf(s.msTotal) })} label={t('learn:LES-08.stat_labels.3')} />
      </View>
      <View style={styles.row}>
        <PlantView stage={plant?.stage ?? 'sprout'} health={plant?.health ?? 'thriving'} size={72} decorative />
        <View style={styles.grow}>
          {end.streakUp && streak ? (
            <Chip kind="status" tone="streak" icon="Plant" label={t('learn:LES-08.streak', { n: streak.current })} testID="end-streak" />
          ) : null}
          <Text variant="body">{end.stageUp ? t('learn:LES-08.plant_leaf') : t('learn:LES-08.plant_watered')}</Text>
        </View>
      </View>
      {!online ? (
        <Text variant="caption" tone="muted">
          {t('learn:LES-08.offline_caption')}
        </Text>
      ) : null}
      <BuddyLine text={petLine} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', gap: 8 },
  tiles: { flexDirection: 'row', gap: 8 },
  tile: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  grow: { flex: 1, gap: 6, alignItems: 'flex-start' },
});
