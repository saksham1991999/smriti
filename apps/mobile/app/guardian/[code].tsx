import { useStoreSelector } from '@smriti/app-core/react';
import { Button, Card, Icon, Spinner, Text } from '@smriti/ui-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { firstName, problemOf, problemText, readRequestAsGuardian, type ConsentDecision, type ConsentForGuardian } from '../../src/features/guardian/services';
import { ConsentReview, GuardianDone, GuardianKicker, GuardianSignIn } from '../../src/features/guardian/ui';
import { parentSession } from '../../src/features/parent/session';
import { useApp, useT } from '../../src/services/context';
import { Screen, Stack } from '../../src/ui/Screen';
import { useOnline } from '../../src/ui/hooks';

type Phase = 'landing' | 'loading' | 'review' | 'done' | 'expired' | 'answered';

/**
 * AUTH-22, the guardian opened `/guardian/{code}` on their own phone: sign in with the parent's
 * own account (the same session as Parent mode), then AUTH-20, then a done line.
 */
export default function GuardianLanding() {
  const app = useApp();
  const t = useT();
  const online = useOnline();
  const { code = '' } = useLocalSearchParams<{ code: string }>();
  const session = parentSession(app);
  const linked = useStoreSelector(session.store, (s) => s.linked);
  const parentName = useStoreSelector(session.store, (s) => s.name);
  const [phase, setPhase] = useState<Phase>('landing');
  const [req, setReq] = useState<ConsentForGuardian | null>(null);
  const [decision, setDecision] = useState<ConsentDecision | null>(null);
  const [error, setError] = useState<string | null>(null);

  const read = useCallback(async () => {
    setPhase('loading');
    setError(null);
    try {
      setReq(await readRequestAsGuardian(session.api, code));
      setPhase('review');
    } catch (err) {
      const p = problemOf(err);
      if (p === 'expired' || p === 'not_found') return setPhase('expired');
      if (p === 'answered') return setPhase('answered');
      setError(problemText(t, p));
      setPhase('landing');
    }
  }, [code, session, t]);

  useEffect(() => {
    app.track('auth_prompt_shown', { reason: 'guardian_link', variant: 'hard', surface: 'native' });
    void session.reload();
  }, [app, session]);
  // Signed in already: straight to AUTH-20.
  useEffect(() => {
    if (linked && phase === 'landing' && !error) void read();
  }, [linked, phase, error, read]);

  const learner = firstName(req?.learner_first_name);
  const leave = () => (router.canGoBack() ? router.back() : router.replace('/learn' as Href));

  if (phase === 'loading') return <Screen testID="AUTH-22"><Spinner label={t('auth:AUTH-22.body')} /></Screen>;
  if (phase === 'expired' || phase === 'answered') {
    return (
      <Screen testID="AUTH-22" footer={<Button variant="secondary" label={t('ui:common.close')} onPress={leave} />}>
        <GuardianKicker />
        <Text variant="title" heading testID="auth22-closed">
          {phase === 'expired' ? t('auth:AUTH-22.expired_title') : t('auth:AUTH-22.used_title')}
        </Text>
        {phase === 'expired' ? <Text variant="body">{t('auth:AUTH-22.expired_body', { first_name: learner || t('auth:WEB-07.your_child') })}</Text> : null}
      </Screen>
    );
  }
  if (phase === 'done') {
    return (
      <Screen testID="AUTH-20-done" footer={<Button variant="secondary" label={t('ui:common.close')} onPress={leave} testID="auth20-close" />}>
        <GuardianKicker />
        <GuardianDone text={decision?.status === 'granted' ? t('auth:AUTH-20.done_guardian_s_own_phone', { first_name: learner || t('auth:WEB-07.your_child') }) : t('auth:AUTH-22.used_title')} />
      </Screen>
    );
  }
  if (phase === 'review' && req) {
    return (
      <Screen testID="AUTH-20">
        <GuardianKicker />
        <ConsentReview api={session.api} code={code} req={req} guardianName={parentName} method="google_own_device" onDecided={(d) => {
            setDecision(d);
            setPhase('done');
          }} />
      </Screen>
    );
  }
  return (
    <Screen testID="AUTH-22">
      <GuardianKicker />
      <Text variant="title" heading>
        {t('auth:AUTH-22.title_no_name_yet_consent_first_variant')}
      </Text>
      <Text variant="body">{t('auth:AUTH-22.body')}</Text>
      <Card tone="sunken">
        <Stack row gap={12} style={styles.top}>
          <Icon name="ShieldCheck" color="primary" />
          <View style={styles.grow}>
            <Text variant="body">{t('auth:AUTH-22.about_line_1', { app_name: app.appName() })}</Text>
            <Text variant="body">{t('auth:AUTH-22.about_line_2')}</Text>
          </View>
        </Stack>
      </Card>
      {linked ? (
        <Stack gap={8}>
          {error ? (
            <Text variant="body" tone="error" testID="guardian-signin-error">
              {error}
            </Text>
          ) : null}
          <Button label={t('auth:AUTH-30.try_again')} disabled={!online} onPress={() => void read()} testID="auth22-retry" />
        </Stack>
      ) : (
        <GuardianSignIn signIn={(dev) => session.signIn(dev)} disabled={!online} error={error} />
      )}
      <Text variant="caption" tone="muted" align="center">
        {t('auth:AUTH-01.legal_footer')}
      </Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  top: { alignItems: 'flex-start' },
  grow: { flex: 1, minWidth: 0, gap: 4 },
});
