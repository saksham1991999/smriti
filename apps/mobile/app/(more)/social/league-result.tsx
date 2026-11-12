import { Banner, Button, LeagueTierBadge, PetLine, Spinner, Text } from '@smriti/ui-native';
import { useQuery } from '@tanstack/react-query';
import { router, type Href } from 'expo-router';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';

import { pk } from '../../../src/features/guardian/services';
import { loadLeagueResult } from '../../../src/features/social/services';
import { crestFor, useLocale, SocialGate } from '../../../src/features/social/ui';
import { useApp, useT } from '../../../src/services/context';
import { Screen, Stack } from '../../../src/ui/Screen';

/** SOC-09, last week's league result: promoted, stayed or a fresh start, with rank and XP. */
export default function LeagueResultScreen() {
  return (
    <SocialGate>
      <LeagueResult />
    </SocialGate>
  );
}

function LeagueResult() {
  const app = useApp();
  const t = useT();
  const locale = useLocale();
  const q = useQuery({ queryKey: ['social', 'league', 'result'], queryFn: () => loadLeagueResult(app) });
  const r = q.data;
  useEffect(() => {
    if (r) app.track('league_result_shown', { result: r.result, tier_before: String(r.tier_before) });
  }, [app, r]);
  const done = () => router.replace('/social/league' as Href);
  const pet = app.store.getState().pet;
  if (q.isPending) return <Screen testID="SOC-09"><Spinner label={t('tutor_social:SOC-09.continue')} /></Screen>;
  const name = r?.tier_name[locale] ?? '';
  const title = !r ? t(pk('tutor_social:SOC-09.none')) : r.result === 'promoted' ? t('tutor_social:SOC-09.promoted_title', { tier_name: name }) : r.result === 'stayed' ? t('tutor_social:SOC-09.stayed_title', { tier_name: name }) : t('tutor_social:SOC-09.demoted_title', { tier_name: name });
  return (
    <Screen testID="SOC-09" footer={<Button label={t('tutor_social:SOC-09.continue')} onPress={done} testID="soc09-continue" />}>
      {q.isError ? <Banner tone="offline" icon="WifiSlash" text={t('tutor_social:SOC-15.offline')} action={{ label: t('tutor_social:AI-02.try_again'), onPress: () => void q.refetch() }} /> : null}
      <Stack gap={16} style={styles.centre}>
        {r ? <LeagueTierBadge name={name} crest={crestFor(app, r.tier_now)} size="lg" /> : null}
        <View accessibilityLiveRegion="polite">
          <Text variant="title" heading align="center" testID="soc09-title">
            {title}
          </Text>
        </View>
        {r?.rank ? (
          <Text variant="heading" numeric align="center" testID="soc09-line">
            {t('tutor_social:SOC-09.result_line', { rank: r.rank, xp: r.xp })}
          </Text>
        ) : null}
        {r?.result === 'demoted' && pet ? <PetLine pet={{ species: pet.species === 'dog' ? 'dog' : 'cat', mood: 'curious' }} petName={pet.name} text={t('tutor_social:SOC-09.pet_line_demoted')} /> : null}
      </Stack>
    </Screen>
  );
}

const styles = StyleSheet.create({
  centre: { alignItems: 'center' },
});
