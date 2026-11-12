import { questBoard, questReward, questTitle, untilReset } from '@smriti/app-core';
import type { MessageKey } from '@smriti/i18n';
import type { IconName } from '@smriti/tokens/ui';
import { Button, Card, Icon, ProgressBar, Text, Toast, TopBar } from '@smriti/ui-native';
import { router, type Href } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useOnline } from '../src/features/guardian/ui';
import { useExperience } from '../src/features/little/experience';
import { claimQuest, useGame, useGameRefresh, type Quest } from '../src/features/pet/game';
import { backToMe, GameLoading, SavedCopyBanner } from '../src/features/pet/ui';
import { useApp, useT } from '../src/services/context';
import { useHaptics } from '../src/ui/hooks';
import { Screen } from '../src/ui/Screen';

const QUEST_ICON: Record<string, IconName> = {
  lessons_completed: 'BookBookmark',
  cards_reviewed: 'Cards',
  reviews: 'Cards',
  study_days: 'CalendarCheck',
  minutes: 'Timer',
  mock_sections: 'Exam',
  practice_questions: 'Barbell',
  correct_answers: 'CheckCircle',
  daily_challenge: 'Lightning',
  focus_sessions: 'Timer',
  xp: 'Star',
};

/**
 * ME-20 quests on `GET /v1/quests`: daily, weekly and event quests with the reward shown up
 * front, and [Claim] on a finished one. Under-10s see daily quests only. Offline shows the saved
 * list and claiming waits for the internet.
 */
export default function Quests() {
  const app = useApp();
  const t = useT();
  const online = useOnline();
  const exp = useExperience();
  const haptics = useHaptics();
  const q = useGame('quests');
  const refresh = useGameRefresh();
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; error: boolean } | null>(null);
  const viewed = useRef(false);

  useEffect(() => {
    if (viewed.current || !q.data) return;
    viewed.current = true;
    const done = (p: string) => String(q.data.data.filter((x) => x.period === p && x.completed).length);
    app.track('quests_viewed', { daily_done: done('daily'), weekly_done: done('weekly') });
  }, [app, q.data]);

  if (!q.data) return <GameLoading testID="ME-20" title={t('me_money:ME-20.title')} failed={q.isError} onRetry={() => void q.refetch()} />;
  const board = questBoard(q.data.data, { under10: exp.gentle });
  const canClaim = online && !q.data.cached;
  const tr = (c: { key: string; values: Record<string, number> }) => t(c.key as MessageKey, c.values);

  const claim = async (quest: Quest) => {
    setBusy(quest.id);
    try {
      await claimQuest(app, quest.id);
      haptics.success();
      app.track('quest_claimed', { quest_id: quest.id, period: quest.period });
      const reward = questReward(quest);
      setToast({ text: reward ? tr(reward) : t('me_money:ME-20.claimed'), error: false });
      refresh();
    } catch {
      setToast({ text: t('auth:AUTH-27.failed'), error: true });
    } finally {
      setBusy(null);
    }
  };

  // One main action per screen: only the first finished quest gets the filled [Claim].
  const firstClaim = [...board.daily, ...board.weekly, ...board.event].find((x) => x.completed && !x.claimed)?.id;
  const card = (quest: Quest) => {
    const title = tr(questTitle(quest));
    const reward = questReward(quest);
    const progress = Math.min(quest.progress, quest.target);
    const done = t('me_money:WEB-09.quest_progress', { x: progress, y: quest.target });
    return (
      <Card key={quest.id} outlined testID={`quest-${quest.id}`}>
        <View style={styles.body}>
          <View style={styles.row}>
            <Icon name={QUEST_ICON[quest.counter ?? ''] ?? 'Target'} color="primary" />
            <Text variant="label" style={styles.grow}>
              {title}
            </Text>
          </View>
          {reward ? (
            <Text variant="caption" tone="muted" testID={`quest-reward-${quest.id}`}>
              {tr(reward)}
            </Text>
          ) : null}
          <ProgressBar value={quest.target ? progress / quest.target : 0} tone="primary" label={title} valueText={done} />
          <View style={styles.row}>
            <Text variant="caption" tone="muted" numeric style={styles.grow}>
              {done}
            </Text>
            {quest.claimed ? (
              <View style={styles.claimed}>
                <Icon name="Check" size={20} color="successText" />
                <Text variant="label" tone="success">
                  {t('me_money:ME-20.claimed')}
                </Text>
              </View>
            ) : quest.completed ? (
              <Button
                size="sm"
                variant={quest.id === firstClaim ? 'primary' : 'secondary'}
                label={t('me_money:ME-20.claim')}
                accessibilityLabel={`${t('me_money:ME-20.claim')}: ${title}`}
                disabled={!canClaim || busy !== null}
                loading={busy === quest.id}
                onPress={() => void claim(quest)}
                testID={`claim-${quest.id}`}
              />
            ) : null}
          </View>
        </View>
      </Card>
    );
  };

  const left = board.daily[0] ? untilReset(board.daily[0].period_end, app.now(), app.deps.timeZone()) : null;
  const section = (title: string, list: Quest[], testID: string) =>
    list.length > 0 ? (
      <View style={styles.section} testID={testID}>
        <Text variant="heading" heading>
          {title}
        </Text>
        {list.map(card)}
      </View>
    ) : null;

  const empty = board.daily.length + board.weekly.length + board.event.length === 0;
  return (
    <Screen
      testID="ME-20"
      footer={!board.claimable ? <Button label={t('me_money:ME-20.start')} onPress={() => router.push('/learn' as Href)} fullWidth testID="quests-start" /> : undefined}
      overlay={
        <Toast
          open={toast !== null}
          message={toast?.text ?? ''}
          tone={toast?.error ? 'error' : 'default'}
          icon={toast?.error ? 'WarningCircle' : 'CheckCircle'}
          onDismiss={() => setToast(null)}
          testID="quests-toast"
        />
      }
    >
      <TopBar title={t('me_money:ME-20.title')} onBack={backToMe} />
      <SavedCopyBanner cached={q.data} />
      {empty ? (
        <Text variant="body" tone="muted" align="center" testID="quests-empty">
          {t('me_money:WEB-09.quests_empty')}
        </Text>
      ) : null}
      {section(left ? t('me_money:ME-20.daily', { time: t('me_money:WEB-09.time_left', left) }) : t('me_money:ME-20.daily.1'), board.daily, 'quests-daily')}
      {section(t('me_money:ME-20.weekly'), board.weekly, 'quests-weekly')}
      {section(t('me_money:ME-20.title'), board.event, 'quests-event')}
      {board.allClaimed ? (
        <Text variant="label" align="center" testID="quests-all-done">
          {t('me_money:ME-20.pet_line_all_done')}
        </Text>
      ) : null}
      {!empty ? (
        <Text variant="caption" tone="muted">
          {t('me_money:ME-20.auto_claimed_note')}
        </Text>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  section: { gap: 12 },
  body: { gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  grow: { flex: 1 },
  claimed: { flexDirection: 'row', alignItems: 'center', gap: 4 },
});
