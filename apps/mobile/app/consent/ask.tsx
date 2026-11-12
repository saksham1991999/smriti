import { useAppStore } from '@smriti/app-core/react';
import type { MessageKey } from '@smriti/i18n';
import { Banner, Button, Card, Icon, Illustration, PetLine, Spinner, Text, TopBar } from '@smriti/ui-native';
import type { IconName } from '@smriti/tokens/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { createConsentRequest, dateText, heldRequest, isScope, problemOf, problemText, retryAtOf, scopeAllowed, type Problem, type Scope } from '../../src/features/guardian/services';
import { guardianKeys, useMyConsent } from '../../src/features/guardian/ui';
import { useApp, useT } from '../../src/services/context';
import { Screen, Stack } from '../../src/ui/Screen';
import { useOnline } from '../../src/ui/hooks';

/**
 * AUTH-18, ask a parent or guardian: why a grown-up has to say yes, then hand the phone over
 * (AUTH-19) or send a link (AUTH-21). The server decides who needs it and when a teen may ask again.
 */
export default function ConsentAsk() {
  const app = useApp();
  const t = useT();
  const qc = useQueryClient();
  const online = useOnline();
  const params = useLocalSearchParams<{ scope?: string; from?: string }>();
  const scope: Scope = isScope(params.scope) && params.scope !== 'account' ? params.scope : 'social';
  const from = params.from?.startsWith('/') ? params.from : '/me';
  const signedIn = useAppStore((s) => s.session.status === 'signed_in');
  const pet = useAppStore((s) => s.pet);
  const consent = useMyConsent();
  const held = useQuery({ queryKey: ['guardian', 'held'], queryFn: () => heldRequest(app) });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ p: Problem; retryAt: string | null } | null>(null);
  const c = consent.data;
  const allowed = scopeAllowed(c, scope);
  const back = () => router.replace(from as Href);

  useEffect(() => {
    if (c && allowed) router.replace(from as Href);
  }, [c, allowed, from]);

  const locale = app.ui.getState().locale;
  const retryAt = problem?.retryAt ?? (c?.retry_at && Date.parse(c.retry_at) > app.now() ? c.retry_at : null);
  const waiting = held.data && held.data.channel === 'link' && c?.state === 'pending' && c.pending_request_id === held.data.id && Date.parse(held.data.expires_at) > app.now() ? held.data : null;
  const disabled = !online || !!retryAt || busy || !signedIn;
  const feature = t(`auth:AUTH-18.feature_${scope}` as MessageKey);

  const ask = async (channel: 'handoff' | 'link') => {
    if (channel === 'link' && waiting) return router.push('/consent/wait' as Href);
    setBusy(true);
    setProblem(null);
    try {
      await createConsentRequest(app, channel, scope, from);
      await qc.invalidateQueries({ queryKey: guardianKeys.all });
      router.push((channel === 'handoff' ? '/consent/handoff' : '/consent/wait') as Href);
    } catch (err) {
      setProblem({ p: problemOf(err), retryAt: retryAtOf(err) });
    } finally {
      setBusy(false);
    }
  };

  const option = (channel: 'handoff' | 'link', icon: IconName, title: string, line: string) => (
    <Card outlined onPress={disabled ? undefined : () => void ask(channel)} accessibilityLabel={`${title}. ${line}`} testID={`auth18-${channel}`}>
      <Stack row gap={12} style={{ minHeight: 56, opacity: disabled ? 0.6 : 1 }}>
        {/* The spec's 56 px tint circle is left out on purpose (owner-approved): the icon stands bare. */}
        <Icon name={icon} size={32} color="primary" />
        <View style={styles.grow}>
          <Text variant="heading">{title}</Text>
          <Text variant="body" tone="muted">
            {line}
          </Text>
        </View>
      </Stack>
    </Card>
  );

  return (
    <Screen testID="AUTH-18" footer={<Button variant="ghost" label={t('auth:AUTH-18.not_now')} onPress={back} testID="auth18-not-now" />}>
      <TopBar onBack={back} />
      {consent.isPending && signedIn ? <Spinner label={t('auth:AUTH-18.title')} /> : null}
      <View style={styles.centre}>
        <Illustration name={pet?.species === 'dog' ? 'dog-wave' : 'cat-wave'} decorative width={160} height={160} />
      </View>
      <Text variant="title" heading>
        {t('auth:AUTH-18.title')}
      </Text>
      <Text variant="body">{t('auth:AUTH-18.body', { feature })}</Text>
      {c?.state === 'declined' && retryAt ? (
        <Banner tone="info" icon="Clock" text={t('auth:WEB-07.blocked', { date: dateText(retryAt, locale) })} testID="auth18-blocked" />
      ) : (
        <Stack gap={12}>
          {option('handoff', 'UserCircle', t('auth:AUTH-18.option_1_title'), t('auth:AUTH-18.option_1_line'))}
          {option('link', 'PaperPlaneRight', t('auth:AUTH-18.option_2_title'), waiting ? t('auth:AUTH-21.waiting') : t('auth:AUTH-18.option_2_line'))}
          {retryAt ? (
            <Text variant="body" tone="muted" testID="auth18-retry">
              {t('auth:WEB-07.declined_retry_date', { date: dateText(retryAt, locale) })}
            </Text>
          ) : null}
        </Stack>
      )}
      {!online ? <Banner tone="offline" icon="WifiSlash" text={t('auth:WEB-07.offline_ask')} testID="auth18-offline" /> : null}
      {!signedIn ? <Button variant="secondary" label={t('me_money:SET-01.guest_button')} onPress={() => router.push({ pathname: '/sign-in', params: { mode: 'hard', reason: 'save_progress' } })} testID="auth18-sign-in" /> : null}
      {problem && !retryAt ? (
        <View accessibilityLiveRegion="assertive">
          <Text variant="body" tone="error" testID="auth18-problem">
            {problemText(t, problem.p)}
          </Text>
        </View>
      ) : null}
      <Text variant="caption" tone="muted">
        {t('auth:AUTH-18.guardian_note')}
      </Text>
      {pet ? <PetLine pet={{ species: pet.species === 'dog' ? 'dog' : 'cat', mood: 'happy' }} petName={pet.name} text={t('auth:AUTH-18.pet_line')} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1, minWidth: 0, gap: 2 },
  centre: { alignItems: 'center' },
});
