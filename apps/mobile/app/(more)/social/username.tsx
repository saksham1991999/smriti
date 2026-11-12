import { Banner, Button, Chip, SettingsGroup, SettingsRow, Spinner, Text } from '@smriti/ui-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Field } from '../../../src/features/shared/Field';
import { socialKeys, SocialGate } from '../../../src/features/social/ui';
import { unwrap } from '@smriti/api-client';
import { useApp, useT } from '../../../src/services/context';
import { Screen, Stack } from '../../../src/ui/Screen';

const MIN = 3;
const MAX = 20;

/**
 * SOC-03, the first visit to Friends: an adult keeps or changes their username and chooses whether
 * others can find them by it; a minor sees only their made-up nickname (R31, no username search).
 */
export default function UsernameScreen() {
  return (
    <SocialGate>
      <Username />
    </SocialGate>
  );
}

function Username() {
  const app = useApp();
  const t = useT();
  const qc = useQueryClient();
  // A POST behind a query: no automatic retries, so a failure does not send it three more times.
  const me = useQuery({ queryKey: ['social', 'me'], queryFn: () => unwrap(app.api.POST('/v1/social/me/first-visit')), retry: false });
  const adult = app.store.getState().profile?.age_band === '18p';
  const [handle, setHandle] = useState('');
  const [discoverable, setDiscoverable] = useState(true);
  const [line, setLine] = useState<{ text: string; ok: boolean } | null>(null);
  const [ideas, setIdeas] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [attempts, setAttempts] = useState(0);
  const [usedIdea, setUsedIdea] = useState(false);
  useEffect(() => {
    if (me.data) {
      setHandle(me.data.handle ?? '');
      setDiscoverable(me.data.discoverable);
    }
  }, [me.data]);
  const done = async () => {
    await qc.invalidateQueries({ queryKey: socialKeys.all });
    router.replace('/friends' as Href);
  };

  const check = async (h: string) => {
    setAttempts((n) => n + 1);
    const c = await unwrap(app.api.GET('/v1/social/handles/{handle}', { params: { path: { handle: h } } }));
    if (c.available) return setLine({ text: t('tutor_social:SOC-03.available'), ok: true });
    if (c.reason !== 'taken') return setLine({ text: c.reason === 'invalid' ? t('tutor_social:SOC-03.rule', { min: MIN, max: MAX }) : t('tutor_social:SOC-03.not_allowed'), ok: false });
    setLine({ text: t('tutor_social:SOC-03.taken'), ok: false });
    // Suggestions are only ones the server says are free.
    const free = await Promise.all([1, 2, 3].map((n) => unwrap(app.api.GET('/v1/social/handles/{handle}', { params: { path: { handle: `${c.handle}_${n}` } } })).catch(() => null)));
    setIdeas(free.filter((x) => x?.available).map((x) => x!.handle));
  };

  const save = async () => {
    setBusy(true);
    setLine(null);
    try {
      if (adult && handle.trim() && handle.trim() !== me.data?.handle) {
        const res = await app.api.PUT('/v1/social/me/handle', { body: { handle: handle.trim() } });
        if (res.error) {
          await check(handle.trim());
          return;
        }
        app.track('handle_set', { attempts: attempts + 1, suggestion_used: usedIdea });
      }
      if (adult && discoverable !== me.data?.discoverable) await unwrap(app.api.PUT('/v1/social/me/privacy', { body: { discoverable } }));
      await done();
    } catch {
      setLine({ text: t('tutor_social:SOC-15.offline'), ok: false });
    } finally {
      setBusy(false);
    }
  };

  if (me.isPending) return <Screen testID="SOC-03"><Spinner label={t('tutor_social:SOC-03.title')} /></Screen>;
  return (
    <Screen testID="SOC-03" footer={<Button label={t('tutor_social:SOC-03.continue')} loading={busy} disabled={busy || me.isError} onPress={() => void save()} testID="soc03-continue" />}>
      {me.isError ? <Banner tone="offline" icon="WifiSlash" text={t('tutor_social:SOC-15.offline')} action={{ label: t('tutor_social:AI-02.try_again'), onPress: () => void me.refetch() }} /> : null}
      <Text variant="title" heading>
        {t('tutor_social:SOC-03.title')}
      </Text>
      {adult ? (
        <Stack gap={12}>
          <Text variant="body">{t('tutor_social:SOC-03.keep_or_change')}</Text>
          <Field
            label={t('tutor_social:SOC-03.title')}
            hideLabel
            value={handle}
            onChangeText={(v) => {
              setHandle(v.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, MAX));
              setLine(null);
              setIdeas([]);
            }}
            onBlur={() => handle.length >= MIN && handle !== me.data?.handle && void check(handle).catch(() => undefined)}
            autoCapitalize="none"
            autoCorrect={false}
            testID="soc03-handle"
          />
          <Text variant="caption" tone="muted">
            {t('tutor_social:SOC-03.rule', { min: MIN, max: MAX })}
          </Text>
          {line ? (
            <View accessibilityLiveRegion="polite">
              <Text variant="label" tone={line.ok ? 'success' : 'error'} testID="soc03-line">
                {line.text}
              </Text>
            </View>
          ) : null}
          {ideas.length ? (
            <View style={styles.wrap}>
              {ideas.map((h) => (
                <Chip key={h} label={`@${h}`} onPress={() => {
                    setHandle(h);
                    setUsedIdea(true);
                    setLine({ text: t('tutor_social:SOC-03.available'), ok: true });
                    setIdeas([]);
                  }} testID={`soc03-idea-${h}`} />
              ))}
            </View>
          ) : null}
          <Text variant="body" tone="muted">
            {t('tutor_social:SOC-03.helper')}
          </Text>
          <SettingsGroup>
            <SettingsRow title={t('tutor_social:SOC-03.discoverable_toggle')} icon="MagnifyingGlass" trailing="switch" checked={discoverable} onCheckedChange={setDiscoverable} testID="soc03-discoverable" />
          </SettingsGroup>
          <Text variant="caption" tone="muted">
            {t('tutor_social:SOC-03.toggle_explainer')}
          </Text>
        </Stack>
      ) : (
        <Text variant="heading" testID="soc03-nickname">
          {t('tutor_social:SOC-03.nickname_row_minor', { public_nickname: me.data?.public_name.text ?? '' })}
        </Text>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
