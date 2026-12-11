import { Banner, Button, EmptyState, PetAvatar, Spinner, Text } from '@smriti/ui-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { unwrap } from '@smriti/api-client';
import { useApp, useT } from '../../src/services/context';
import { acceptInvite, personName, species, type Person } from '../../src/features/social/services';
import { socialKeys, SocialGate } from '../../src/features/social/ui';
import { BackHeader, Screen } from '../../src/ui/Screen';

type Outcome = 'self' | 'already_friends' | 'invalid';

/**
 * SOC-04 from a friend's invite link (`/invite/{code}`, the path `GET /v1/friends/invite` hands
 * out): who it is from, then one action to add them. The server's gate runs first (SocialGate),
 * so a guest or a minor without consent sees SOC-02 and nothing social is called.
 */
export default function InviteLink() {
  return (
    <SocialGate>
      <Invite />
    </SocialGate>
  );
}

function Invite() {
  const app = useApp();
  const t = useT();
  const qc = useQueryClient();
  // `via=qr` from a scanned code (scan/parse.ts `scannedInviteHref`); anything else is a shared link.
  const { code = '', via } = useLocalSearchParams<{ code: string; via?: string }>();
  const preview = useQuery({
    queryKey: ['social', 'invite', code],
    queryFn: () => unwrap(app.api.GET('/v1/friends/invite/{code}', { params: { path: { code } } })),
  });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [added, setAdded] = useState<Person | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const minor = app.store.getState().profile?.age_band !== '18p';
  const friends = () => router.replace('/friends' as Href);

  const add = async () => {
    setBusy(true);
    setFailed(false);
    const out = await acceptInvite(app, code, via === 'qr' ? 'qr' : 'link').catch(() => null);
    setBusy(false);
    if (out === null) return setFailed(true);
    if (typeof out === 'string') return setOutcome(out);
    app.track('friend_add_method', { method: 'invite_open' });
    void qc.invalidateQueries({ queryKey: socialKeys.all });
    setAdded(out.person);
  };

  const v = preview.data;
  // Once added, the refetched preview says `already_friends`: the added person stays on screen.
  const state: Outcome | 'ok' | null = added ? 'ok' : (outcome ?? (preview.isError ? null : v ? (v.state === 'ok' && !v.inviter ? 'invalid' : v.state) : null));
  const person = added ?? v?.inviter ?? null;
  const done = added ? t('tutor_social:SOC-04.added_toast', { name: personName(added, t) }) : null;
  const footer = done ? (
    <Button label={t('tutor_social:SOC-01.title')} onPress={friends} fullWidth testID="invite-friends" />
  ) : state === 'ok' ? (
    <Button label={t('tutor_social:SOC-04.add_friend')} icon="UserPlus" loading={busy} disabled={busy || !app.deps.network.isOnline()} onPress={() => void add()} fullWidth testID="invite-add" />
  ) : undefined;

  return (
    <Screen testID="SOC-04-invite" footer={footer}>
      <BackHeader title={t('tutor_social:SOC-04.title')} backLabel={t('ui:common.back')} onBack={() => (router.canGoBack() ? router.back() : friends())} />
      {state === null && !preview.isError ? <Spinner label={t('tutor_social:SOC-04.title')} /> : null}
      {state === null && preview.isError ? <Banner tone="offline" icon="WifiSlash" text={t('tutor_social:SOC-15.offline')} action={{ label: t('tutor_social:AI-02.try_again'), onPress: () => void preview.refetch() }} testID="invite-offline" /> : null}
      {state === 'self' || state === 'already_friends' || state === 'invalid' ? (
        <EmptyState
          illustration="ui-search-empty"
          alt=""
          text={state === 'self' ? t('tutor_social:SOC-04.own_link') : state === 'already_friends' ? t('tutor_social:SOC-04.already_friends') : t('tutor_social:SOC-04.link_invalid')}
          action={{ label: t('tutor_social:SOC-01.title'), onPress: friends }}
          testID={`invite-${state}`}
        />
      ) : null}
      {state === 'ok' && person ? (
        <View style={styles.center}>
          <PetAvatar species={species(person)} size={96} alt={personName(person, t)} />
          <Text variant="title" heading align="center" testID="invite-title">
            {done ?? t('tutor_social:SOC-04.confirm_title', { name: personName(person, t) })}
          </Text>
        </View>
      ) : null}
      {state === 'ok' && !done && minor ? <Banner tone="info" icon="ShieldCheck" text={t('tutor_social:SOC-04.safety_line_minors')} /> : null}
      {failed ? (
        <Text variant="caption" tone="error" align="center" testID="invite-error">
          {t('learn:LES-11.error')}
        </Text>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', gap: 16, paddingTop: 24 },
});
