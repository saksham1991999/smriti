import { useAppStore } from '@smriti/app-core/react';
import type { MessageKey } from '@smriti/i18n';
import { Button, Chip, Icon, Illustration, Spinner, Text, useTheme } from '@smriti/ui-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, type Href } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { askHref, firstName, forgetRequest, heldRequest, loadRequestStatus, problemOf, problemText, readRequestAsGuardian, SCOPE_NAME, type ConsentDecision, type ConsentForGuardian } from '../../src/features/guardian/services';
import { createEphemeralSession } from '../../src/features/guardian/session';
import { ConsentResult, ConsentReview, GuardianDone, GuardianKicker, GuardianSignIn } from '../../src/features/guardian/ui';
import { useApp, useT } from '../../src/services/context';
import { Screen, Stack } from '../../src/ui/Screen';
import { useOnline } from '../../src/ui/hooks';

type Phase = 'student' | 'guardian' | 'review' | 'done' | 'result';

/**
 * AUTH-19 hand the phone, then AUTH-20 on this phone, then AUTH-23. The guardian signs in on a
 * memory-only session: the teen's session is never touched and nothing stays after the decision.
 */
export default function ConsentHandoff() {
  const app = useApp();
  const t = useT();
  const theme = useTheme();
  const qc = useQueryClient();
  const online = useOnline();
  const teenId = useAppStore((s) => s.session.userId);
  const teenName = firstName(useAppStore((s) => s.profile?.display_name));
  const pet = useAppStore((s) => s.pet);
  const held = useQuery({ queryKey: ['guardian', 'held'], queryFn: () => heldRequest(app) });
  const g = useMemo(() => createEphemeralSession(app), [app]);
  const [phase, setPhase] = useState<Phase>('student');
  const [req, setReq] = useState<ConsentForGuardian | null>(null);
  const [guardianName, setGuardianName] = useState<string | null>(null);
  const [decision, setDecision] = useState<ConsentDecision | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const h = held.data?.channel === 'handoff' ? held.data : null;

  // The guardian never stays signed in on the teen's phone (flow §6.10 step 5).
  useEffect(() => () => void g.signOut(), [g]);
  useEffect(() => {
    if (held.isFetched && !h) router.replace(askHref('social', '/me') as Href);
  }, [held.isFetched, h]);
  if (!h) return <Screen testID="AUTH-19">{null}</Screen>;

  const feature = t(`auth:AUTH-18.feature_${h.scopes.find((s) => s !== 'account') ?? 'social'}` as MessageKey);
  const learner = firstName(req?.learner_first_name) || teenName;
  const giveBack = () => {
    void g.signOut();
    setError(null);
    setPhase('student');
  };

  const signIn = async (dev?: { email: string; name: string }) => {
    setError(null);
    const r = await g.signIn(dev);
    if (r !== 'ok') return r;
    if ((await g.userId()) === teenId) {
      await g.signOut();
      setError(problemText(t, 'is_learner', teenName));
      return 'ok' as const;
    }
    try {
      setReq(await readRequestAsGuardian(g.api, h.code));
      setGuardianName(firstName(dev?.name) || null);
      setPhase('review');
    } catch (err) {
      await g.signOut();
      const p = problemOf(err);
      if (p === 'expired') setExpired(true);
      else setError(problemText(t, p, teenName));
    }
    return 'ok' as const;
  };

  if (phase === 'student') {
    return (
      <Screen testID="AUTH-19" footer={<Button label={t('auth:AUTH-19.student_button')} onPress={() => setPhase('guardian')} testID="auth19-they-have-it" />}>
        <View style={styles.centre}>
          <Illustration name={pet?.species === 'dog' ? 'dog-wave' : 'cat-wave'} decorative width={200} height={200} />
          <Text variant="title" heading align="center">
            {t('auth:AUTH-19.student_title')}
          </Text>
        </View>
        <Button variant="ghost" label={t('auth:AUTH-18.not_now')} onPress={() => router.replace(h.from as Href)} testID="auth19-cancel" />
      </Screen>
    );
  }

  if (phase === 'result') return <Result id={h.id} decision={decision} onContinue={async () => { await forgetRequest(app); await qc.invalidateQueries({ queryKey: ['guardian'] }); await qc.invalidateQueries({ queryKey: ['social'] }); router.replace(h.from as Href); }} onSendNew={() => void forgetRequest(app).then(() => router.replace(askHref(h.scopes.find((s) => s !== 'account') ?? 'social', h.from) as Href))} />;

  if (phase === 'done') {
    return (
      <Screen testID="AUTH-20-done">
        <GuardianKicker />
        <GuardianDone text={t('auth:AUTH-20.done_give_back_same_phone', { first_name: learner || t('auth:WEB-07.your_child') })} action={<Button label={t('auth:AUTH-23.continue')} onPress={() => setPhase('result')} testID="auth20-given-back" />} />
      </Screen>
    );
  }

  if (phase === 'review' && req) {
    return (
      <Screen testID="AUTH-20">
        <GuardianKicker />
        <ConsentReview
          api={g.api}
          code={h.code}
          req={req}
          guardianName={guardianName}
          method="google_same_device"
          onNotYou={() => {
            void g.signOut();
            setReq(null);
            setPhase('guardian');
          }}
          onDecided={(d) => {
            void g.signOut();
            setDecision(d);
            setPhase('done');
          }}
        />
      </Screen>
    );
  }

  return (
    <Screen testID="AUTH-19-guardian">
      <GuardianKicker />
      <Text variant="title" heading testID="auth19-guardian-title">
        {teenName ? t('auth:AUTH-19.guardian_title', { first_name: teenName, feature, app_name: app.appName() }) : t('auth:WEB-07.guardian_title_no_name', { feature, app_name: app.appName() })}
      </Text>
      <Text variant="body">{t('auth:AUTH-19.guardian_body')}</Text>
      <View style={[styles.chips, { backgroundColor: theme.colors.surfaceSunken, borderRadius: theme.radius.card }]}>
        {h.scopes.map((s) => (
          <Chip key={s} kind="status" label={t(SCOPE_NAME[s])} />
        ))}
      </View>
      <Stack row gap={8}>
        <Icon name="LockSimple" size={20} color="inkMuted" />
        <Text variant="body" tone="muted" style={styles.grow}>
          {t('auth:AUTH-19.separate_promise')}
        </Text>
      </Stack>
      {expired ? (
        <Text variant="body" tone="error" testID="auth19-expired">
          {t('auth:WEB-07.handoff_expired')}
        </Text>
      ) : (
        <GuardianSignIn signIn={signIn} disabled={!online} error={error} />
      )}
      <Button variant="ghost" label={t('auth:AUTH-19.give_back')} onPress={giveBack} testID="auth19-give-back" />
    </Screen>
  );
}

function Result({ id, decision, onContinue, onSendNew }: { id: string; decision: ConsentDecision | null; onContinue: () => void; onSendNew: () => void }) {
  const app = useApp();
  const t = useT();
  const status = useQuery({ queryKey: ['guardian', 'request', id], retry: false, queryFn: () => loadRequestStatus(app, id) });
  if (!decision && status.isPending) return <Screen testID="AUTH-23"><Spinner label={t('auth:AUTH-23.continue')} /></Screen>;
  const st = decision?.status ?? status.data?.status;
  return (
    <Screen testID="AUTH-23">
      <ConsentResult status={st === 'granted' ? 'granted' : st === 'declined' ? 'declined' : 'expired'} scopes={decision?.consent?.scopes ?? status.data?.granted_scopes ?? []} retryAt={status.data?.retry_at ?? null} onContinue={onContinue} onSendNew={onSendNew} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  centre: { alignItems: 'center', gap: 16 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, padding: 16 },
  grow: { flex: 1, minWidth: 0 },
});
