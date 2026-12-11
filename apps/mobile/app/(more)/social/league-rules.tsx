import { Button, Icon, Text } from '@smriti/ui-native';
import type { IconName } from '@smriti/tokens/ui';
import { useQuery } from '@tanstack/react-query';
import { router, type Href } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { loadLeague } from '../../../src/features/social/services';
import { useLocale } from '../../../src/features/social/ui';
import { useApp, useT } from '../../../src/services/context';
import { BackHeader, Screen, Stack } from '../../../src/ui/Screen';

/**
 * SOC-24, how leagues work: the week rollover, the promotion and demotion zones, and how to sit a
 * week out. The numbers come from the league when it is cached, else the config flags — the same
 * sources the web sheet reads, never hard-coded.
 */
export default function LeagueRules() {
  const app = useApp();
  const t = useT();
  const locale = useLocale();
  // The league screen's cached answer, when the learner came from there.
  const league = useQuery({ queryKey: ['social', 'league'], queryFn: () => loadLeague(app), staleTime: 30_000 }).data;
  const adult = app.ageBand() === '18p';
  const close = String(app.flags.get('league.close_time'));
  const size = Number(app.flags.get('league.group_size'));
  const promote = league?.promote_count ?? Number(app.flags.get('league.promote_count'));
  const demote = league?.demote_count ?? Number(app.flags.get('league.demote_count'));
  const back = () => (router.canGoBack() ? router.back() : router.replace('/social/league' as Href));
  const rows: [IconName, string][] = [
    ['Clock', t('tutor_social:SOC-24.week', { close_time: close })],
    ['UsersThree', t('tutor_social:SOC-24.groups', { size })],
    ['Lightning', t('tutor_social:SOC-24.xp')],
    ['TrendUp', t('tutor_social:SOC-24.zones', { n: promote, m: demote })],
    ['ShieldCheck', t(adult ? 'tutor_social:SOC-24.join_adults' : 'tutor_social:SOC-24.join_teens')],
    ['Info', t('tutor_social:SOC-24.names')],
    ['CloudArrowUp', t('tutor_social:SOC-24.late_sync')],
    ['Check', t('tutor_social:SOC-24.fair_play')],
  ];

  return (
    <Screen testID="SOC-24" footer={<Button label={t('tutor_social:SOC-24.got_it')} onPress={back} testID="soc24-got-it" />}>
      <BackHeader title={t('tutor_social:SOC-24.title')} backLabel={t('ui:common.back')} onBack={back} />
      <Stack gap={14}>
        {rows.map(([icon, text], i) => (
          <Stack row gap={12} key={i} style={styles.row}>
            <Icon name={icon} color="inkMuted" />
            <Text variant="body" style={styles.grow}>
              {text}
            </Text>
          </Stack>
        ))}
        <Text variant="caption" tone="muted" numeric>
          {t('tutor_social:SOC-24.tiers')}
        </Text>
        <Stack row gap={12} style={styles.row}>
          <Icon name="SignOut" color="inkMuted" />
          <Text variant="body" style={styles.grow} testID="soc24-opt-out">
            {t('tutor_social:SOC-24.opt_out')}
          </Text>
        </Stack>
      </Stack>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 32 },
  grow: { flex: 1, minWidth: 0 },
});
