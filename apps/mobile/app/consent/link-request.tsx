import { useAppStore } from '@smriti/app-core/react';
import { Banner, Button, Card, Illustration, Spinner, Text, TopBar } from '@smriti/ui-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { answerLinkRequest, claimLinkRequest, loadNotice, loadTeenLinkRequests, pk, problemOf, problemText, type Problem } from '../../src/features/guardian/services';
import { guardianKeys } from '../../src/features/guardian/ui';
import { Field } from '../../src/features/shared/Field';
import { useApp, useT } from '../../src/services/context';
import { Screen, Stack } from '../../src/ui/Screen';
import { useOnline } from '../../src/ui/hooks';

/**
 * AUTH-27 on the teen's phone: a parent asked (SET-18 "Link your teen") to be this teen's
 * guardian. [Yes, link] opens the consent request the parent answers on AUTH-20; [This isn't my
 * parent] links nothing. `?code=` claims a code from the parent's QR or typed by the teen;
 * `?id=` opens one request (the `guardian_link_request` push).
 */
export default function LinkRequest() {
  const app = useApp();
  const t = useT();
  const qc = useQueryClient();
  const online = useOnline();
  const params = useLocalSearchParams<{ id?: string; code?: string }>();
  const pet = useAppStore((s) => s.pet);
  const signedIn = useAppStore((s) => s.session.status === 'signed_in');
  const list = useQuery({ queryKey: ['guardian', 'link-requests', 'teen'], enabled: signedIn, retry: false, queryFn: () => loadTeenLinkRequests(app) });
  const notice = useQuery({ queryKey: ['guardian', 'notice', app.ui.getState().locale], retry: false, queryFn: () => loadNotice(app) });
  const [code, setCode] = useState('');
  const [claimed, setClaimed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [answered, setAnswered] = useState<'accepted' | 'declined' | null>(null);
  const leave = () => (router.canGoBack() ? router.back() : router.replace('/settings' as Href));

  const claim = async (raw: string) => {
    if (!raw.trim()) return;
    setBusy(true);
    setProblem(null);
    try {
      const r = await claimLinkRequest(app, raw);
      setClaimed(r.id);
      setCode('');
      await list.refetch();
    } catch (err) {
      setProblem(problemOf(err));
    } finally {
      setBusy(false);
    }
  };
  // A code from the parent's QR claims only once the teen is signed in (sign-in returns here).
  useEffect(() => {
    if (params.code && signedIn) void claim(params.code);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.code, signedIn]);

  const want = claimed ?? params.id ?? null;
  const open = (list.data ?? []).filter((r) => r.status === 'pending' && Date.parse(r.expires_at) > app.now());
  const req = open.find((r) => r.id === want) ?? open[0] ?? null;

  const answer = async (accept: boolean) => {
    if (!req) return;
    setBusy(true);
    setProblem(null);
    try {
      await answerLinkRequest(app, req.id, accept, notice.data ? notice.data.version : null);
      if (accept) app.track('guardian_consent_requested', { channel: 'link', gate: 'features', scopes: req.scopes });
      else app.track('guardian_consent_decided', { channel: 'link', decision: 'declined' });
      setAnswered(accept ? 'accepted' : 'declined');
      await qc.invalidateQueries({ queryKey: guardianKeys.all });
    } catch (err) {
      const p = problemOf(err);
      if (p === 'notice_outdated') void notice.refetch();
      setProblem(p);
    } finally {
      setBusy(false);
    }
  };

  const problemLine = problem ? (problem === 'offline' ? t('auth:AUTH-27.offline') : problem === 'server' ? t('auth:AUTH-27.failed') : problemText(t, problem)) : null;

  return (
    <Screen testID="AUTH-27">
      <TopBar onBack={leave} />
      <View style={styles.centre}>
        <Illustration name={pet?.species === 'dog' ? 'dog-wave' : 'cat-wave'} decorative width={160} height={160} />
      </View>
      {!signedIn ? (
        <Stack gap={12}>
          <Text variant="body" testID="auth27-sign-in-needed">
            {t('auth:WEB-07.identity_required')}
          </Text>
          <Button label={t('me_money:SET-01.guest_button')} onPress={() => router.push({ pathname: '/sign-in', params: { mode: 'hard', reason: 'save_progress' } })} testID="auth27-sign-in" />
        </Stack>
      ) : null}
      {signedIn && list.isPending ? <Spinner label={t('auth:AUTH-27.yes')} /> : null}
      {!online ? <Banner tone="offline" icon="WifiSlash" text={t('auth:AUTH-27.offline')} testID="auth27-offline" /> : null}
      {answered ? (
        <Stack gap={16}>
          <View accessibilityLiveRegion="polite">
            <Text variant="title" heading testID="auth27-answered">
              {answered === 'accepted' ? t(pk('auth:AUTH-27.linked')) : t('auth:AUTH-27.no_result')}
            </Text>
          </View>
          <Button label={t('auth:AUTH-23.continue')} onPress={leave} testID="auth27-done" />
        </Stack>
      ) : req ? (
        <Stack gap={16}>
          <Text variant="title" heading testID="auth27-title">
            {t('auth:AUTH-27.title', { parent_first_name: req.parent_first_name ?? '' })}
          </Text>
          <Text variant="body">{t('auth:AUTH-27.body')}</Text>
          {notice.isError ? (
            <Stack gap={8}>
              <Text variant="body" tone="error" testID="auth27-notice-unavailable">
                {t('auth:AUTH-20.notice_unavailable')}
              </Text>
              <Button variant="secondary" size="sm" label={t('auth:AUTH-30.try_again')} onPress={() => void notice.refetch()} />
            </Stack>
          ) : null}
          {/* The teen's OK records the notice version shown, so it waits for the notice. */}
          <Button label={t('auth:AUTH-27.yes')} loading={busy} disabled={busy || !online || !notice.data} onPress={() => void answer(true)} testID="auth27-yes" />
          <Button variant="ghost" label={t('auth:AUTH-27.no')} disabled={busy || !online} onPress={() => void answer(false)} testID="auth27-no" />
        </Stack>
      ) : list.data || list.isError ? (
        <Stack gap={16}>
          {list.data ? (
            <Text variant="body" tone="muted" testID="auth27-empty">
              {t(pk('auth:AUTH-27.empty'))}
            </Text>
          ) : null}
          <Card>
            <Stack gap={12}>
              <Text variant="heading">{t(pk('auth:AUTH-27.code_heading'))}</Text>
              <Field label={t(pk('auth:AUTH-27.code_label'))} value={code} onChangeText={setCode} autoCapitalize="characters" autoCorrect={false} maxLength={12} testID="auth27-code" />
              <Button variant="secondary" label={t(pk('auth:AUTH-27.code_submit'))} loading={busy} disabled={!code.trim() || busy || !online} onPress={() => void claim(code)} testID="auth27-claim" />
            </Stack>
          </Card>
        </Stack>
      ) : null}
      {problemLine || list.isError ? (
        <View accessibilityLiveRegion="assertive">
          <Text variant="body" tone="error" testID="auth27-problem">
            {problemLine ?? problemText(t, problemOf(list.error))}
          </Text>
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  centre: { alignItems: 'center' },
});
