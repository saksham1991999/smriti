import { bandForClass } from '@smriti/app-core';
import type { MessageKey } from '@smriti/i18n';
import { Banner, Button, ChoiceChips, Icon, Illustration, OptionCard, Sheet, Switch, Text, TopBar, useTheme } from '@smriti/ui-native';
import type { IconName } from '@smriti/tokens/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, type Href } from 'expo-router';
import { useRef, useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';

import { CONSENT_NOTICE_VERSION, loadNotice, problemOf, problemText, SCOPES, type Problem, type Scope } from '../../../src/features/guardian/services';
import { useOnline } from '../../../src/features/guardian/ui';
import { parentSession } from '../../../src/features/parent/session';
import { ParentOnly } from '../../../src/features/parent/ui';
import { rememberClass } from '../../../src/features/profile/switch';
import { Field } from '../../../src/features/shared/Field';
import { unwrap } from '../../../src/services/api';
import { useApp, useT } from '../../../src/services/context';
import { useHaptics } from '../../../src/ui/hooks';
import { Screen, Stack } from '../../../src/ui/Screen';

/** Classes a managed child can be in: the API takes the `u10` and `10_12` bands (class 1 to 7). */
const CLASSES = [1, 2, 3, 4, 5, 6, 7] as const;
const SCOPE_ICON: Record<Scope, IconName> = {
  account: 'CloudCheck',
  social: 'UsersThree',
  community: 'Cards',
  voice: 'SpeakerHigh',
  uploads: 'CloudArrowUp',
};

/**
 * AUTH-26 add a child, with the AUTH-20 child variant on the same screen: the parent creates a
 * managed account (`POST /v1/guardian/children`) and gives consent as they create it. Only the
 * first name, the age band and the class (AUTH-26, 1 to 7) go to the server.
 * Voice is never offered to under-10s (the server drops it too).
 */
export default function AddChild() {
  return (
    <ParentOnly>
      <AddChildForm />
    </ParentOnly>
  );
}

function AddChildForm() {
  const app = useApp();
  const t = useT();
  const theme = useTheme();
  const qc = useQueryClient();
  const online = useOnline();
  const haptics = useHaptics();
  const notice = useQuery({
    queryKey: ['guardian', 'notice', app.ui.getState().locale],
    queryFn: () => loadNotice(app),
    retry: false,
  });
  const [name, setName] = useState('');
  const [cls, setCls] = useState<number | null>(null);
  const [on, setOn] = useState<Set<Scope>>(() => new Set<Scope>(['account']));
  const [declared, setDeclared] = useState(false);
  const [never, setNever] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [made, setMade] = useState<{ id: string; name: string } | null>(null);
  // One idempotency key per distinct request, so a retry after a lost answer never makes a second child.
  const attempt = useRef<{ body: string; key: string } | null>(null);

  const firstName = name.trim();
  const band = cls === null ? null : bandForClass(cls);
  const scopes = SCOPES.filter((s) => !(s === 'voice' && band === 'u10'));
  const url = notice.data?.url && notice.data.url.startsWith('https://') ? notice.data.url : null;
  // A published notice must be readable before anyone agrees to it (AUTH-20 "Notice unavailable").
  const noticeBroken = notice.isError || Boolean(notice.data?.version && (!notice.data.published || !url));
  const ready = firstName.length > 0 && band !== null && declared && online && Boolean(notice.data) && !noticeBroken;
  const back = () => (router.canGoBack() ? router.back() : router.replace('/parent' as Href));

  const create = async () => {
    if (!ready || busy || band === null || cls === null) return;
    setBusy(true);
    setProblem(null);
    const body = {
      first_name: firstName,
      age_band: band as 'u10' | '10_12',
      scopes: scopes.filter((s) => on.has(s)),
      declaration: true as const,
      notice_version: notice.data?.version ?? CONSENT_NOTICE_VERSION,
      locale: app.ui.getState().locale,
      school_class: cls,
    };
    const sig = JSON.stringify(body);
    if (attempt.current?.body !== sig) attempt.current = { body: sig, key: app.newId() };
    try {
      const child = await unwrap(parentSession(app).api.POST('/v1/guardian/children', { params: { header: { 'Idempotency-Key': attempt.current.key } }, body }));
      attempt.current = null;
      await rememberClass(app, child.user_id, cls);
      app.track('child_profile_created', { adopted_guest: false, class_band: band });
      haptics.success();
      await qc.invalidateQueries({ queryKey: ['parent'] });
      await qc.invalidateQueries({ queryKey: ['profiles'] });
      setMade({ id: child.user_id, name: child.first_name });
    } catch (err) {
      const p = problemOf(err);
      if (p === 'notice_outdated') {
        setDeclared(false);
        void notice.refetch();
      }
      setProblem(p);
    } finally {
      setBusy(false);
    }
  };

  if (made) {
    return (
      <Screen
        testID="AUTH-26-done"
        footer={<Button label={t('me_money:SET-14.switch_to' as MessageKey, { child: made.name })} onPress={() => router.push({ pathname: '/profile-picker', params: { to: made.id } } as Href)} fullWidth testID="auth26-switch" />}
      >
        <TopBar onBack={back} />
        <Stack gap={16} style={styles.centre}>
          <Icon name="CheckCircle" size={32} color="successText" />
          <View accessibilityLiveRegion="polite">
            <Text variant="title" heading align="center" testID="auth26-created">
              {t('auth:AUTH-26.created_toast', { child_name: made.name })}
            </Text>
          </View>
        </Stack>
      </Screen>
    );
  }

  return (
    <Screen testID="AUTH-26" footer={<Button label={t('auth:AUTH-26.create')} loading={busy} disabled={!ready} onPress={() => void create()} fullWidth testID="auth26-create" />}>
      <TopBar onBack={back} title={t('auth:AUTH-19.guardian_kicker')} />
      {!online ? <Banner tone="offline" icon="WifiSlash" text={t('me_money:SET-14.offline')} testID="auth26-offline" /> : null}
      <View style={[styles.art, { borderRadius: theme.radius.card }]}>
        <Illustration name="scene-parent-child" fallback={['scene-student-laptop']} decorative width={210} height={140} />
      </View>
      <Text variant="title" heading>
        {t('auth:AUTH-26.title')}
      </Text>

      <Stack gap={6}>
        <Field label={t('auth:AUTH-26.name_label')} value={name} onChangeText={setName} maxLength={20} autoCapitalize="words" autoComplete="off" autoCorrect={false} testID="auth26-name" />
        <Text variant="caption" tone="muted">
          {t('auth:AUTH-26.name_hint')}
        </Text>
      </Stack>

      <ChoiceChips
        label={t('auth:AUTH-26.class_label')}
        options={CLASSES.map((n) => ({
          value: String(n),
          label: t('auth:AUTH-26.class_chip', { n }),
        }))}
        value={cls === null ? [] : [String(cls)]}
        onChange={(v) => setCls(v[0] ? Number(v[0]) : null)}
        testID="auth26-class"
      />

      <Text variant="heading" heading>
        {t('auth:AUTH-20.title', { first_name: firstName || t('auth:WEB-07.your_child') })}
      </Text>
      <View
        style={[
          styles.list,
          {
            backgroundColor: theme.colors.surface,
            borderRadius: theme.radius.card,
            borderColor: theme.colors.line,
          },
        ]}
        accessibilityRole="list"
      >
        {scopes.map((s, i) => {
          const title = t(`auth:AUTH-20.row_${s}.1` as MessageKey);
          const line = t(`auth:AUTH-20.row_${s}.2` as MessageKey);
          return (
            <View key={s} style={[styles.row, i > 0 ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.colors.line } : null]} testID={`auth26-scope-${s}`}>
              <Icon name={SCOPE_ICON[s]} color="primary" />
              <View style={styles.grow}>
                <Text variant="label">{title}</Text>
                <Text variant="body" tone="muted">
                  {line}
                </Text>
              </View>
              {s === 'account' ? (
                <Text variant="caption" tone="primary">
                  {t('auth:AUTH-20.needed_chip')}
                </Text>
              ) : (
                <Switch
                  checked={on.has(s)}
                  hideLabel
                  label={`${title}. ${line}`}
                  disabled={busy}
                  onCheckedChange={(v) =>
                    setOn((prev) => {
                      const next = new Set(prev);
                      if (v) next.add(s);
                      else next.delete(s);
                      return next;
                    })
                  }
                  testID={`auth26-switch-${s}`}
                />
              )}
            </View>
          );
        })}
      </View>
      <OptionCard
        kind="choice"
        multiple
        label={t('auth:AUTH-20.declaration', {
          first_name: firstName || t('auth:WEB-07.your_child'),
        })}
        state={declared ? 'selected' : 'idle'}
        onPress={() => setDeclared((v) => !v)}
        testID="auth26-declaration"
      />
      <View style={styles.wrap}>
        {url ? <Button variant="ghost" size="sm" label={t('auth:AUTH-20.notice_link')} onPress={() => void Linking.openURL(url)} testID="auth26-notice" /> : null}
        <Button variant="ghost" size="sm" label={t('auth:AUTH-20.never_link')} onPress={() => setNever(true)} testID="auth26-never" />
      </View>
      <Text variant="caption" tone="muted">
        {t('auth:AUTH-26.stored_line')} {t('auth:AUTH-20.change_later')}
      </Text>
      {noticeBroken ? (
        <Stack gap={8}>
          <Text variant="body" tone="error" testID="auth26-notice-unavailable">
            {t('auth:AUTH-20.notice_unavailable')}
          </Text>
          <Button variant="secondary" size="sm" label={t('auth:AUTH-30.try_again')} onPress={() => void notice.refetch()} />
        </Stack>
      ) : null}
      {problem ? (
        <View accessibilityLiveRegion="assertive">
          <Text variant="body" tone="error" testID="auth26-problem">
            {problemText(t, problem, firstName)}
          </Text>
        </View>
      ) : null}
      <Sheet open={never} onOpenChange={setNever} title={t('auth:AUTH-20.never_link')} height="40">
        <Text variant="body">{t('auth:AUTH-20.never_list_sheet')}</Text>
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  centre: { alignItems: 'center', paddingTop: 48 },
  art: { alignSelf: 'center', overflow: 'hidden' },
  list: { borderWidth: StyleSheet.hairlineWidth },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, padding: 16 },
  grow: { flex: 1, gap: 4 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
