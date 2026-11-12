import { Banner, Button, Dialog, Icon, PetAvatar, PetLine, Spinner, StatTile, Text } from '@smriti/ui-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { endDuo, loadDuos, nudgeDuo, personName } from '../../../../src/features/social/services';
import { pk } from '../../../../src/features/guardian/services';
import { avatarOf, CheerSheet, socialKeys, SocialGate } from '../../../../src/features/social/ui';
import { useApp, useT } from '../../../../src/services/context';
import { BackHeader, Screen, Stack } from '../../../../src/ui/Screen';

/** SOC-25, one Duo: the shared streak, who studied today, Nudge, Cheer and End Duo. */
export default function DuoDetailScreen() {
  return (
    <SocialGate>
      <DuoDetail />
    </SocialGate>
  );
}

function DuoDetail() {
  const app = useApp();
  const t = useT();
  const qc = useQueryClient();
  const { id } = useLocalSearchParams<{ id: string }>();
  const duos = useQuery({ queryKey: ['social', 'duos'], queryFn: () => loadDuos(app) });
  const [sheet, setSheet] = useState<'nudge' | 'cheer' | null>(null);
  const [ending, setEnding] = useState(false);
  const [error, setError] = useState(false);
  const pet = app.store.getState().pet;
  const back = () => (router.canGoBack() ? router.back() : router.replace('/social/duos' as Href));
  const d = duos.data?.find((x) => x.id === id && x.status === 'active');

  if (duos.isPending) return <Screen testID="SOC-25"><Spinner label={t('tutor_social:SOC-12.title')} /></Screen>;
  if (!d) {
    return (
      <Screen testID="SOC-25">
        <BackHeader title={t('tutor_social:SOC-12.title')} backLabel={t('ui:common.back')} onBack={back} />
        {duos.isError ? <Banner tone="offline" icon="WifiSlash" text={t('tutor_social:SOC-15.offline')} action={{ label: t('tutor_social:AI-02.try_again'), onPress: () => void duos.refetch() }} /> : <Text variant="body" testID="soc25-missing">{t(pk('tutor_social:SOC-25.missing'))}</Text>}
      </Screen>
    );
  }
  const name = personName(d.partner, t);
  const line = d.me_today && d.partner_today ? t('tutor_social:SOC-25.pet_line_both_done') : d.me_today ? t('tutor_social:SOC-25.pet_line_you_done', { name }) : t('tutor_social:SOC-25.pet_line_neither');
  const end = async () => {
    setEnding(false);
    setError(false);
    try {
      await endDuo(app, d.id);
      app.track('duo_ended', { end_reason: 'ended_by_me', streak: d.shared_streak });
      await qc.invalidateQueries({ queryKey: socialKeys.all });
      back();
    } catch {
      setError(true);
    }
  };

  return (
    <Screen testID="SOC-25">
      <BackHeader title={t('tutor_social:SOC-25.title', { name })} backLabel={t('ui:common.back')} onBack={back} />
      <View style={styles.centre}>
        <PetAvatar species={avatarOf(d.partner).species} size={88} alt={name} />
      </View>
      <View style={styles.tiles}>
        <View style={styles.grow}>
          <StatTile value={String(d.shared_streak)} label={t('tutor_social:SOC-25.streak', { n: d.shared_streak })} icon="Plant" tint />
        </View>
        <View style={styles.grow}>
          <StatTile value={String(d.best_streak)} label={t('tutor_social:SOC-25.best', { best: d.best_streak })} />
        </View>
      </View>
      <Text variant="heading">{t('tutor_social:SOC-25.today')}</Text>
      <Stack gap={8}>
        <Side who={t('tutor_social:SOC-25.you')} done={d.me_today} />
        <Side who={name} done={d.partner_today} />
      </Stack>
      {pet ? <PetLine pet={{ species: pet.species === 'dog' ? 'dog' : 'cat', mood: d.me_today ? 'happy' : 'curious' }} petName={pet.name} text={line} /> : null}
      <Stack gap={8}>
        {!d.partner_today ? <Button icon="Bell" label={t('tutor_social:SOC-25.nudge', { name })} onPress={() => setSheet('nudge')} testID="soc25-nudge" /> : null}
        <Button variant="secondary" icon="HandsClapping" label={t('tutor_social:SOC-25.cheer')} onPress={() => setSheet('cheer')} testID="soc25-cheer" />
        <Button variant="destructive" label={t('tutor_social:SOC-25.end_duo')} onPress={() => setEnding(true)} testID="soc25-end" />
      </Stack>
      {error ? (
        <Text variant="body" tone="error" testID="soc25-error">
          {t('tutor_social:SOC-15.offline')}
        </Text>
      ) : null}
      {sheet && d.partner.user_id ? <CheerSheet open kind={sheet} onClose={() => setSheet(null)} to={d.partner.user_id} name={name} send={sheet === 'nudge' ? (preset) => nudgeDuo(app, d.id, preset).then(() => 'sent' as const) : undefined} /> : null}
      <Dialog open={ending} onOpenChange={setEnding} title={t('tutor_social:SOC-25.end_confirm', { name })} confirm={{ label: t('tutor_social:SOC-25.end_duo'), destructive: true, onPress: () => void end() }} cancel={{ label: t('ui:common.back'), onPress: () => setEnding(false) }} testID="soc25-end-confirm" />
    </Screen>
  );
}

function Side({ who, done }: { who: string; done: boolean }) {
  const t = useT();
  const label = done ? t('tutor_social:SOC-25.done') : t('tutor_social:SOC-25.not_yet');
  return (
    <View style={styles.side} accessible accessibilityLabel={`${who}, ${label}`}>
      <Icon name={done ? 'CheckCircle' : 'Circle'} size={24} weight={done ? 'fill' : 'bold'} color={done ? 'successText' : 'inkMuted'} />
      <Text variant="label" style={styles.grow}>
        {who}
      </Text>
      <Text variant="caption" tone={done ? 'success' : 'muted'}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  centre: { alignItems: 'center' },
  tiles: { flexDirection: 'row', gap: 12 },
  grow: { flex: 1, minWidth: 0 },
  side: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 },
});
