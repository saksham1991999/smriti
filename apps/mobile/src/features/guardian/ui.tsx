import type { ApiClient } from '@smriti/api-client';
import { useAppStore } from '@smriti/app-core/react';
import type { MessageKey } from '@smriti/i18n';
import { Button, Chip, GoogleButton, Icon, Illustration, OptionCard, PetLine, Sheet, Switch, Text, TrustLine, useTheme } from '@smriti/ui-native';
import type { IconName } from '@smriti/tokens/ui';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { Linking, Platform, StyleSheet, View } from 'react-native';

import { useApp, useT } from '../../services/context';
import { Stack } from '../../ui/Screen';
import { Field } from '../shared/Field';
import { confirmConsent, declineConsent, firstName, loadMyConsent, loadNotice, problemOf, problemText, SCOPE_NAME, SCOPES, type ConsentDecision, type ConsentForGuardian, type Problem, type Scope } from './services';
import type { SignInOutcome } from './session';

export const guardianKeys = { all: ['guardian'] as const, consent: ['guardian', 'consent'] as const };

const SCOPE_ICON: Record<Scope, IconName> = { account: 'CloudCheck', social: 'UsersThree', community: 'Cards', voice: 'SpeakerHigh', uploads: 'CloudArrowUp' };

/** Online state that re-renders when the connection changes. */
export function useOnline(): boolean {
  const app = useApp();
  const [online, setOnline] = useState(() => app.deps.network.isOnline());
  useEffect(() => app.deps.network.subscribe(setOnline), [app]);
  return online;
}

/** The caller's own consent (`GET /v1/guardian/consent`), for signed-in learners only. */
export function useMyConsent() {
  const app = useApp();
  const signedIn = useAppStore((s) => s.session.status === 'signed_in');
  return useQuery({ queryKey: guardianKeys.consent, enabled: signedIn, retry: false, staleTime: 15_000, queryFn: () => loadMyConsent(app) });
}

/** Guardian-facing pages (auth §0.1): no pet, the "For parents and guardians" line on top. */
export function GuardianKicker() {
  const t = useT();
  return (
    <Stack row gap={8}>
      <Illustration name="logo-mark" decorative width={24} height={24} />
      <Text variant="caption" tone="muted" heading>
        {t('auth:AUTH-19.guardian_kicker')}
      </Text>
    </Stack>
  );
}

/**
 * The guardian's Google sign-in (AUTH-19, AUTH-22). The dev build has no Google account picker,
 * so it asks for a test email and name, as SET-13 does.
 */
export function GuardianSignIn({ signIn, disabled, error }: { signIn: (dev?: { email: string; name: string }) => Promise<SignInOutcome>; disabled?: boolean; error?: string | null }) {
  const app = useApp();
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [dev, setDev] = useState(false);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [line, setLine] = useState<string | null>(null);
  const go = async (identity?: { email: string; name: string }) => {
    if (app.deps.google.kind === 'dev' && !identity) return setDev(true);
    setBusy(true);
    setLine(null);
    const r = await signIn(identity);
    setBusy(false);
    if (r === 'offline') setLine(t('auth:AUTH-30.offline_line'));
    else if (r === 'error') setLine(t('auth:AUTH-30.our_side_line'));
  };
  const shown = error ?? line;
  return (
    <Stack gap={12}>
      {dev ? (
        <>
          <Field label={app.tPending('learn:WEB-01.dev_email')} value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" testID="guardian-dev-email" />
          <Field label={app.tPending('learn:WEB-01.dev_name')} value={name} onChangeText={setName} testID="guardian-dev-name" />
          <Button label={app.tPending('learn:WEB-01.dev_submit')} disabled={!email.includes('@') || busy || disabled} loading={busy} onPress={() => void go({ email, name })} testID="guardian-dev-submit" />
        </>
      ) : (
        <GoogleButton loading={busy} disabled={busy || disabled} onPress={() => void go()} platform={Platform.OS === 'web' ? 'web' : Platform.OS === 'ios' ? 'ios' : 'android'} testID="guardian-google" />
      )}
      {shown ? (
        <View accessibilityLiveRegion="polite">
          <Text variant="body" tone="error" testID="guardian-signin-error">
            {shown}
          </Text>
        </View>
      ) : null}
      <TrustLine />
    </Stack>
  );
}

/**
 * AUTH-20, review and agree, as the guardian on either phone. Scopes come from the request; the
 * declaration must be ticked; the notice version the server publishes is the one recorded.
 */
export function ConsentReview({
  api,
  code,
  req,
  guardianName,
  method,
  initialOn,
  onDecided,
  onNotYou,
}: {
  api: ApiClient;
  code: string;
  req: ConsentForGuardian;
  guardianName: string | null;
  method: 'google_same_device' | 'google_own_device';
  /** The switches that start on: the teen's asked scopes by default (AUTH-20 "Default"). */
  initialOn?: Scope[];
  onDecided: (d: ConsentDecision) => void;
  onNotYou?: () => void;
}) {
  const app = useApp();
  const t = useT();
  const theme = useTheme();
  const online = useOnline();
  const notice = useQuery({ queryKey: ['guardian', 'notice', app.ui.getState().locale], queryFn: () => loadNotice(app), retry: false });
  const asked = SCOPES.filter((s) => s === 'account' || req.scopes.includes(s));
  const [on, setOn] = useState<Set<Scope>>(() => new Set(initialOn ? ['account', ...initialOn] : asked));
  const [declared, setDeclared] = useState(false);
  const [busy, setBusy] = useState<'agree' | 'decline' | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [never, setNever] = useState(false);
  const learner = firstName(req.learner_first_name) || t('auth:WEB-07.your_child');
  const url = notice.data?.url && notice.data.url.startsWith('https://') ? notice.data.url : null;
  // A published notice must be readable before anyone agrees to it (AUTH-20 "Notice unavailable").
  const noticeBroken = notice.isError || Boolean(notice.data?.version && (!notice.data.published || !url));
  const noticeReady = Boolean(notice.data) && !notice.isFetching && !noticeBroken;

  const decide = async (agree: boolean) => {
    setBusy(agree ? 'agree' : 'decline');
    setProblem(null);
    try {
      const d = agree ? await confirmConsent(app, api, code, asked.filter((s) => on.has(s)), method, notice.data?.version ?? null) : await declineConsent(app, api, code);
      app.track('guardian_consent_decided', { channel: method === 'google_same_device' ? 'handoff' : 'link', decision: d.status === 'granted' ? 'agreed' : 'declined', scopes_granted: (d.consent?.scopes ?? []).join('.') || null, age_assurance: 'self_declared' });
      onDecided(d);
    } catch (err) {
      const p = problemOf(err);
      if (p === 'notice_outdated') {
        setDeclared(false);
        void notice.refetch();
      }
      setProblem(p);
    } finally {
      setBusy(null);
    }
  };
  const closed = problem === 'expired' || problem === 'answered';

  return (
    <Stack gap={16}>
      <Text variant="title" heading testID="auth20-title">
        {t('auth:AUTH-20.title', { first_name: learner })}
      </Text>
      {guardianName ? (
        <Stack row gap={8} style={styles.wrap}>
          <Text variant="body" tone="muted">
            {t('auth:AUTH-20.signed_in_as', { guardian_first_name: guardianName })}
          </Text>
          {onNotYou ? <Button variant="ghost" size="sm" label={t('auth:AUTH-20.not_you')} onPress={onNotYou} testID="auth20-not-you" /> : null}
        </Stack>
      ) : null}
      <View style={[styles.list, { backgroundColor: theme.colors.surface, borderRadius: theme.radius.card, borderColor: theme.colors.line }]} accessibilityRole="list">
        {asked.map((s, i) => {
          const title = t(`auth:AUTH-20.row_${s}.1` as MessageKey);
          const line = t(`auth:AUTH-20.row_${s}.2` as MessageKey);
          return (
            <View key={s} style={[styles.row, i > 0 ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.colors.line } : null]} testID={`auth20-row-${s}`}>
              <Icon name={SCOPE_ICON[s]} color="primary" />
              <View style={styles.grow}>
                <Text variant="label">{title}</Text>
                <Text variant="body" tone="muted">
                  {line}
                </Text>
              </View>
              {s === 'account' ? (
                <Chip kind="status" tone="primary" label={t('auth:AUTH-20.needed_chip')} />
              ) : (
                <Switch
                  checked={on.has(s)}
                  hideLabel
                  label={`${title}. ${line}`}
                  disabled={busy !== null}
                  onCheckedChange={(v) =>
                    setOn((prev) => {
                      const next = new Set(prev);
                      if (v) next.add(s);
                      else next.delete(s);
                      return next;
                    })
                  }
                  testID={`auth20-switch-${s}`}
                />
              )}
            </View>
          );
        })}
      </View>
      <OptionCard kind="choice" multiple label={t('auth:AUTH-20.declaration', { first_name: learner })} state={declared ? 'selected' : 'idle'} onPress={() => setDeclared((v) => !v)} testID="auth20-declaration" />
      <View style={styles.wrap}>
        {url ? <Button variant="ghost" size="sm" label={t('auth:AUTH-20.notice_link')} onPress={() => void Linking.openURL(url)} testID="auth20-notice" /> : null}
        <Button variant="ghost" size="sm" label={t('auth:AUTH-20.never_link')} onPress={() => setNever(true)} testID="auth20-never" />
      </View>
      <Text variant="caption" tone="muted">
        {t('auth:AUTH-20.change_later')}
      </Text>
      {noticeBroken ? (
        <Stack gap={8}>
          <Text variant="body" tone="error" testID="auth20-notice-unavailable">
            {t('auth:AUTH-20.notice_unavailable')}
          </Text>
          <Button variant="secondary" size="sm" label={t('auth:AUTH-30.try_again')} onPress={() => void notice.refetch()} />
        </Stack>
      ) : null}
      {problem ? (
        <View accessibilityLiveRegion="assertive">
          <Text variant="body" tone="error" testID="auth20-problem">
            {problemText(t, problem, learner)}
          </Text>
        </View>
      ) : null}
      {!closed ? (
        <Stack gap={8}>
          <Button label={t('auth:AUTH-20.agree')} loading={busy === 'agree'} disabled={!declared || !online || busy !== null || !noticeReady} onPress={() => void decide(true)} testID="auth20-agree" />
          <Button variant="ghost" label={t('auth:AUTH-20.no_thanks')} loading={busy === 'decline'} disabled={!online || busy !== null} onPress={() => void decide(false)} testID="auth20-decline" />
        </Stack>
      ) : null}
      <Sheet open={never} onOpenChange={setNever} title={t('auth:AUTH-20.never_link')} height="40">
        <Text variant="body">{t('auth:AUTH-20.never_list_sheet')}</Text>
      </Sheet>
    </Stack>
  );
}

/** The guardian's "done" line after AUTH-20 (a calm check, no pet). */
export function GuardianDone({ text, action }: { text: string; action?: ReactNode }) {
  return (
    <Stack gap={16} style={styles.centre}>
      <Icon name="CheckCircle" size={32} color="successText" />
      <View accessibilityLiveRegion="polite">
        <Text variant="title" heading align="center" testID="auth20-done">
          {text}
        </Text>
      </View>
      {action}
    </Stack>
  );
}

/** AUTH-23 on the teen's phone: agreed, declined, expired or revoked. Never sad: it isn't the teen's fault. */
export function ConsentResult({ status, scopes, retryAt, feature, onContinue, onSendNew }: { status: 'granted' | 'declined' | 'expired' | 'revoked'; scopes: Scope[]; retryAt: string | null; feature?: string; onContinue: () => void; onSendNew: () => void }) {
  const app = useApp();
  const t = useT();
  const pet = useAppStore((s) => s.pet);
  const locale = app.ui.getState().locale;
  const species = pet?.species === 'dog' ? 'dog' : 'cat';
  const title =
    status === 'granted' ? t('auth:AUTH-23.agreed_title') : status === 'declined' ? t('auth:AUTH-23.declined_title') : status === 'revoked' ? t('auth:AUTH-23.revoked_title', { feature: feature ?? '' }) : t('auth:AUTH-23.expired_title');
  return (
    <Stack gap={16} style={styles.centre}>
      <Illustration name={status === 'granted' ? `${species}-celebrate` : species === 'dog' ? 'dog-wave' : 'cat-plant'} fallback={[`${species}-wave`]} decorative width={200} height={200} />
      <View accessibilityLiveRegion="polite">
        <Text variant="title" heading align="center" testID="auth23-title">
          {title}
        </Text>
      </View>
      {status === 'granted' ? (
        <>
          <Text variant="body" align="center">
            {t('auth:AUTH-23.agreed_body')}
          </Text>
          <View style={[styles.wrap, styles.centreRow]} accessibilityRole="list" testID="auth23-scopes">
            {scopes.map((s) => (
              <Chip key={s} kind="status" tone="success" icon="CheckCircle" label={t(SCOPE_NAME[s])} />
            ))}
          </View>
        </>
      ) : null}
      {status === 'declined' ? (
        <Text variant="body" align="center" testID="auth23-body">
          {retryAt ? t('auth:AUTH-23.declined_body', { app_name: app.appName(), date: new Intl.DateTimeFormat(locale === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'long' }).format(new Date(retryAt)) }) : t('auth:AUTH-23.revoked_body')}
        </Text>
      ) : null}
      {status === 'revoked' ? (
        <Text variant="body" align="center">
          {t('auth:AUTH-23.revoked_body')}
        </Text>
      ) : null}
      {status === 'expired' ? (
        <Text variant="body" align="center">
          {t('auth:AUTH-23.expired_body')}
        </Text>
      ) : null}
      {pet && status !== 'expired' ? <PetLine pet={{ species, mood: status === 'granted' ? 'excited' : 'curious' }} petName={pet.name} text={status === 'granted' ? t('auth:AUTH-23.pet_line_agreed') : t('auth:AUTH-23.pet_line_declined')} /> : null}
      {status === 'expired' ? (
        <Stack gap={8} style={styles.full}>
          <Button label={t('auth:AUTH-23.send_new')} onPress={onSendNew} testID="auth23-send-new" />
          <Button variant="ghost" label={t('auth:AUTH-18.not_now')} onPress={onContinue} testID="auth23-continue" />
        </Stack>
      ) : (
        <View style={styles.full}>
          <Button label={t('auth:AUTH-23.continue')} onPress={onContinue} testID="auth23-continue" />
        </View>
      )}
    </Stack>
  );
}

const styles = StyleSheet.create({
  list: { borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  row: { minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12 },
  grow: { flex: 1, minWidth: 0, gap: 2 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  centreRow: { justifyContent: 'center' },
  centre: { alignItems: 'center' },
  full: { alignSelf: 'stretch' },
});
