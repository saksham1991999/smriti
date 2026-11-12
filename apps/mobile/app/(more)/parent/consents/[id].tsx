import type { MessageKey } from '@smriti/i18n';
import { Banner, Button, Card, Chip, Dialog, Spinner, Text, Toast, TopBar } from '@smriti/ui-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { dateText, firstName, loadLearners, problemOf, problemText, SCOPE_NAME, SCOPES, withdrawScope, type Problem, type Scope } from '../../../../src/features/guardian/services';
import { useOnline } from '../../../../src/features/guardian/ui';
import { ParentOnly } from '../../../../src/features/parent/ui';
import { useApp, useT } from '../../../../src/services/context';
import { Screen, Stack } from '../../../../src/ui/Screen';

const EFFECT: Record<Scope, MessageKey> = {
  account: 'me_money:SET-17.effect_account',
  social: 'me_money:SET-17.effect_social',
  community: 'me_money:SET-17.effect_sharing',
  voice: 'me_money:SET-17.effect_voice',
  uploads: 'me_money:SET-17.effect_photo',
};

/**
 * SET-17, what a linked teen's account may do. [Turn off] withdraws one scope at once
 * (`DELETE /v1/guardian/consents/{id}/scopes/{scope}`). [Allow] needs the teen's OK first, so it
 * opens SET-18's link code: the teen confirms on their phone and the parent agrees on AUTH-20.
 */
export default function Consents() {
  return (
    <ParentOnly>
      <ConsentRows />
    </ParentOnly>
  );
}

function ConsentRows() {
  const app = useApp();
  const t = useT();
  const qc = useQueryClient();
  const online = useOnline();
  const { id } = useLocalSearchParams<{ id: string }>();
  const learners = useQuery({ queryKey: ['parent', 'learners'], queryFn: () => loadLearners(app) });
  const [off, setOff] = useState<Scope | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const learner = learners.data?.find((l) => l.user_id === id);
  const child = firstName(learner?.first_name) || t('me_money:SET-14.your_child');
  const consent = learner?.consent && !learner.consent.revoked_at ? learner.consent : null;
  const locale = app.ui.getState().locale;
  const back = () => (router.canGoBack() ? router.back() : router.replace('/parent' as Href));

  const turnOff = async (scope: Scope) => {
    if (!consent) return;
    setOff(null);
    setBusy(true);
    setProblem(null);
    try {
      await withdrawScope(app, consent.id, scope);
      app.track('consent_withdrawn', { consent_type: scope });
      setToast(t('me_money:SET-17.turned_off'));
      await qc.invalidateQueries({ queryKey: ['parent'] });
    } catch (err) {
      setProblem(problemOf(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen testID="SET-17">
      <TopBar title={t('me_money:SET-17.title', { child })} onBack={back} />
      {!online ? <Banner tone="offline" icon="WifiSlash" text={t('me_money:SET-14.offline')} /> : null}
      {learners.isPending ? <Spinner label={t('me_money:SET-17.title', { child })} /> : null}
      {learners.isError ? <Banner tone="warning" icon="Warning" text={problemText(t, problemOf(learners.error))} action={{ label: t('auth:AUTH-30.try_again'), onPress: () => void learners.refetch() }} /> : null}
      {learners.data && !learner ? <Text variant="body">{t('me_money:SET-14.not_linked')}</Text> : null}
      {learner
        ? SCOPES.map((s) => {
            const allowed = Boolean(consent?.scopes.includes(s));
            return (
              <Card key={s} testID={`set17-row-${s}`}>
                <Stack gap={8}>
                  <Stack row gap={8}>
                    <Text variant="label" style={styles.grow}>
                      {t(SCOPE_NAME[s])}
                    </Text>
                    <Chip kind="status" tone={allowed ? 'success' : 'neutral'} icon={allowed ? 'CheckCircle' : undefined} label={allowed && consent ? t('me_money:SET-17.status_allowed', { date: dateText(consent.consented_at, locale) }) : t('me_money:SET-17.status_not')} />
                  </Stack>
                  <Text variant="body" tone="muted">
                    {t(EFFECT[s], { child })}
                  </Text>
                  {s !== 'account' && learner.kind === 'consent' ? (
                    <View style={styles.end}>
                      {allowed ? (
                        <Button size="sm" variant="secondary" label={t('me_money:SET-17.turn_off')} disabled={!online || busy} onPress={() => setOff(s)} testID={`set17-off-${s}`} />
                      ) : (
                        <Button size="sm" label={t('me_money:SET-17.allow')} disabled={!online} onPress={() => router.push('/parent/link-teen' as Href)} testID={`set17-allow-${s}`} />
                      )}
                    </View>
                  ) : null}
                </Stack>
              </Card>
            );
          })
        : null}
      {problem ? (
        <Text variant="body" tone="error" testID="set17-problem">
          {problemText(t, problem)}
        </Text>
      ) : null}
      <Dialog
        open={off !== null}
        onOpenChange={(o) => (o ? undefined : setOff(null))}
        title={off ? t('me_money:SET-17.off_title', { scope: t(SCOPE_NAME[off]) }) : ''}
        description={t('me_money:SET-17.off_body', { child })}
        confirm={{ label: t('me_money:SET-17.turn_off'), destructive: true, onPress: () => off && void turnOff(off) }}
        cancel={{ label: t('me_money:SET-17.cancel'), onPress: () => setOff(null) }}
        testID="set17-confirm"
      />
      <Toast open={toast !== null} message={toast ?? ''} icon="CheckCircle" onDismiss={() => setToast(null)} testID="set17-toast" />
    </Screen>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1, minWidth: 0 },
  end: { flexDirection: 'row', justifyContent: 'flex-end' },
});
