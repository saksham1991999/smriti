import { Banner, ChoiceChips, EmptyState, LeaderboardRow, Spinner, Text } from '@smriti/ui-native';
import { useQuery } from '@tanstack/react-query';
import { router, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { loadBoard, personName, type Board } from '../../../src/features/social/services';
import { SocialGate } from '../../../src/features/social/ui';
import { useApp, useT } from '../../../src/services/context';
import { BackHeader, Screen, Stack } from '../../../src/ui/Screen';

const SCOPES: Board['scope'][] = ['friends', 'squad', 'school', 'city', 'all_india'];

/**
 * SOC-10, leaderboards by scope and period. Names arrive resolved for the viewer (R31); a board the
 * server can't show yet says why (no school or city picked, not in a squad).
 */
export default function LeaderboardsScreen() {
  return (
    <SocialGate>
      <Leaderboards />
    </SocialGate>
  );
}

function Leaderboards() {
  const app = useApp();
  const t = useT();
  const [scope, setScope] = useState<Board['scope']>('friends');
  const [period, setPeriod] = useState<Board['period']>('week');
  // All time is offered on the all-India board only (docs/ux/tutor-social.md SOC-10).
  const per = scope === 'all_india' ? period : 'week';
  const board = useQuery({ queryKey: ['social', 'board', scope, per], queryFn: () => loadBoard(app, scope, per) });
  useEffect(() => {
    app.track('leaderboard_viewed', { scope, period: per });
  }, [app, scope, per]);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/friends' as Href));
  const b = board.data;
  const reason = b && !b.available ? (b.reason === 'school_not_set' ? t('tutor_social:SOC-10.pick_school') : b.reason === 'city_not_set' ? t('tutor_social:SOC-10.pick_city') : b.reason === 'no_squad' ? t('tutor_social:SOC-10.not_in_a_squad') : t('tutor_social:SOC-10.unavailable')) : null;

  return (
    <Screen testID="SOC-10">
      <BackHeader title={t('tutor_social:SOC-10.title')} backLabel={t('ui:common.back')} onBack={back} />
      <ChoiceChips label={t('tutor_social:SOC-10.title')} hideLabel options={SCOPES.map((s, i) => ({ value: s, label: t(`tutor_social:SOC-10.scopes.${i + 1}` as never) }))} value={[scope]} onChange={(v) => v[0] && setScope(v[0] as Board['scope'])} testID="soc10-scope" />
      <ChoiceChips label={t('tutor_social:SOC-10.periods')} hideLabel options={[{ value: 'week', label: t('tutor_social:SOC-10.periods.1') }, ...(scope === 'all_india' ? [{ value: 'all_time', label: t('tutor_social:SOC-10.periods.2') }] : [])]} value={[per]} onChange={(v) => v[0] && setPeriod(v[0] as Board['period'])} testID="soc10-period" />
      {board.isPending ? <Spinner label={t('tutor_social:SOC-10.title')} /> : null}
      {board.isError ? <Banner tone="offline" icon="WifiSlash" text={t('tutor_social:SOC-10.unavailable')} action={{ label: t('tutor_social:AI-02.try_again'), onPress: () => void board.refetch() }} /> : null}
      {reason ? (
        <Text variant="body" tone="muted" testID="soc10-reason">
          {reason}
        </Text>
      ) : null}
      {b?.available && scope === 'friends' && b.rows.length <= 1 ? <EmptyState text={t('tutor_social:SOC-10.empty_friends')} action={{ label: t('tutor_social:SOC-01.empty_cta'), onPress: () => router.push('/social/add' as Href) }} testID="soc10-empty" /> : null}
      {b?.available && b.me ? (
        <Text variant="heading" numeric testID="soc10-my-rank">
          {t('tutor_social:SOC-10.your_rank', { rank: b.me.rank })}
        </Text>
      ) : null}
      {b?.available ? (
        <View testID="soc10-rows">
          <Stack gap={4}>
            {b.rows.map((r) => (
              <LeaderboardRow key={`${r.rank}-${r.person.user_id ?? ''}`} rank={r.rank} avatar={{ kind: 'pet', species: r.person.avatar?.species === 'dog' ? 'dog' : 'cat' }} name={personName(r.person, t)} score={`${r.xp} XP`} isSelf={r.person.is_self} testID={`soc10-row-${r.rank}`} />
            ))}
          </Stack>
        </View>
      ) : null}
    </Screen>
  );
}
