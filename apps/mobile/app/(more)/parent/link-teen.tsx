import { Banner, Button, Card, Text, TopBar } from '@smriti/ui-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  cancelLinkRequest,
  createLinkRequest,
  durationText,
  loadLinkRequests,
  madeLinkRequests,
  pk,
  problemOf,
  problemText,
  readRequestAsGuardian,
  type ConsentForGuardian,
  type GuardianLinkRequest,
  type PendingKey,
  type Problem,
} from '../../../src/features/guardian/services';
import { ConsentReview, GuardianDone } from '../../../src/features/guardian/ui';
import { parentSession } from '../../../src/features/parent/session';
import { ParentOnly } from '../../../src/features/parent/ui';
import { QrCode } from '../../../src/features/social/QrCode';
import { shareOrCopy } from '../../../src/features/social/ui';
import { useApp, useT } from '../../../src/services/context';
import { Screen, Stack } from '../../../src/ui/Screen';
import { useOnline } from '../../../src/ui/hooks';

const STATUS: Record<GuardianLinkRequest['status'], PendingKey> = {
  pending: 'me_money:SET-18.status_pending',
  accepted: 'me_money:SET-18.status_accepted_no_name',
  declined: 'me_money:SET-18.status_declined',
  expired: 'me_money:SET-18.status_expired',
  cancelled: 'me_money:SET-18.status_cancelled',
};

/**
 * SET-18 path 2 (auth §6.11): the parent makes a link code, the teen scans or types it on their
 * own phone and says yes (AUTH-27), then the parent picks what the teen can use on AUTH-20.
 */
export default function LinkTeen() {
  return (
    <ParentOnly>
      <Link />
    </ParentOnly>
  );
}

function Link() {
  const app = useApp();
  const t = useT();
  const qc = useQueryClient();
  const online = useOnline();
  const api = parentSession(app).api;
  // Waits for the teen like AUTH-21 does: every 5 s while a code is open, fresh on every visit.
  const requests = useQuery({
    queryKey: ['parent', 'link-requests'],
    queryFn: () => loadLinkRequests(app),
    refetchOnMount: 'always',
    refetchInterval: (q) => (online && q.state.data?.some((r) => r.status === 'pending') ? 5000 : false),
  });
  const mine = useQuery({ queryKey: ['parent', 'link-requests', 'made'], queryFn: () => madeLinkRequests(app) });
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [review, setReview] = useState<{ code: string; req: ConsentForGuardian } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const locale = app.ui.getState().locale;
  const back = () => (router.canGoBack() ? router.back() : router.replace('/parent' as Href));
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ['parent'] });
  };

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setProblem(null);
    try {
      await fn();
      await refresh();
    } catch (err) {
      setProblem(problemOf(err));
    } finally {
      setBusy(null);
    }
  };

  const list = requests.data ?? [];
  const live = list.find((r) => r.status === 'pending' && Date.parse(r.expires_at) > app.now() && mine.data?.[r.id]);
  const shown = live && mine.data ? { ...live, ...mine.data[live.id]! } : null;

  if (done) {
    return (
      <Screen testID="AUTH-20-done" footer={<Button label={t('me_money:SET-14.back_parent')} onPress={() => router.replace('/parent' as Href)} testID="set18-back-parent" />}>
        <GuardianDone text={t('auth:AUTH-20.done_guardian_s_own_phone', { first_name: done })} />
      </Screen>
    );
  }
  if (review) {
    return (
      <Screen testID="AUTH-20">
        <TopBar onBack={() => setReview(null)} />
        <ConsentReview
          api={api}
          code={review.code}
          req={review.req}
          guardianName={parentSession(app).store.getState().name}
          method="google_own_device"
          initialOn={[]}
          onDecided={(d) => {
            void refresh();
            if (d.status === 'granted') setDone(review.req.learner_first_name ?? t('auth:WEB-07.your_child'));
            else setReview(null);
          }}
        />
      </Screen>
    );
  }

  const openReview = (r: GuardianLinkRequest) =>
    run(r.id, async () => {
      const code = mine.data?.[r.id]?.code;
      if (code) setReview({ code, req: await readRequestAsGuardian(api, code) });
    });

  return (
    <Screen testID="SET-18-link">
      <TopBar title={t(pk('me_money:SET-18.link_title'))} onBack={back} />
      {!online ? <Banner tone="offline" icon="WifiSlash" text={t('me_money:SET-14.offline')} /> : null}
      <Text variant="body">{t(pk('me_money:SET-18.link_body'))}</Text>
      {shown ? (
        <Card testID="set18-code-card">
          <Stack gap={12} style={styles.centre}>
            <QrCode value={shown.link} label={t(pk('me_money:SET-18.link_qr_a11y'))} testID="set18-qr" />
            <View accessible accessibilityLabel={`${t(pk('auth:AUTH-27.code_label'))}: ${shown.code.split('').join(' ')}`}>
              <Text variant="display" numeric align="center" testID="set18-code">
                {shown.code}
              </Text>
            </View>
            <Text variant="caption" tone="muted" align="center">
              {t('auth:AUTH-21.expires', { duration: durationText(Date.parse(shown.expires_at) - app.now(), locale) })}
            </Text>
            <Button icon="PaperPlaneRight" label={t('auth:AUTH-21.share')} onPress={() => void shareOrCopy(t(pk('me_money:SET-18.link_share_message'), { app_name: app.appName(), link: shown.link }), shown.link)} testID="set18-share" />
          </Stack>
        </Card>
      ) : (
        <Button label={t(pk('me_money:SET-18.link_make'))} icon="Plus" loading={busy === 'make'} disabled={!online || busy !== null || mine.isPending} onPress={() => void run('make', () => createLinkRequest(app))} testID="set18-make" />
      )}
      {problem ? (
        <View accessibilityLiveRegion="assertive">
          <Text variant="body" tone="error" testID="set18-problem">
            {problemText(t, problem)}
          </Text>
        </View>
      ) : null}
      {requests.isError ? <Banner tone="warning" icon="Warning" text={problemText(t, problemOf(requests.error))} action={{ label: t('auth:AUTH-30.try_again'), onPress: () => void requests.refetch() }} /> : null}
      {list.length ? (
        <Stack gap={8}>
          <Text variant="heading">{t(pk('me_money:SET-18.requests'))}</Text>
          {list.map((r) => {
            const pending = r.status === 'pending' && Date.parse(r.expires_at) > app.now();
            const canReview = r.status === 'accepted' && Boolean(r.consent_request_id) && Boolean(mine.data?.[r.id]);
            return (
              <Card key={r.id} testID={`set18-request-${r.id}`}>
                <Stack row gap={12}>
                  <View style={styles.grow}>
                    <Text variant="label">{r.status === 'accepted' && r.learner_first_name ? t(pk('me_money:SET-18.status_accepted'), { name: r.learner_first_name }) : t(pk(STATUS[pending || r.status !== 'pending' ? r.status : 'expired']))}</Text>
                    {r.status === 'accepted' && !canReview ? (
                      <Text variant="caption" tone="muted">
                        {t(pk('me_money:SET-18.review_elsewhere'))}
                      </Text>
                    ) : null}
                  </View>
                  {pending ? <Button size="sm" variant="ghost" label={t('auth:AUTH-21.cancel')} loading={busy === r.id} disabled={!online || busy !== null} onPress={() => void run(r.id, () => cancelLinkRequest(app, r.id))} testID={`set18-cancel-${r.id}`} /> : null}
                  {canReview ? <Button size="sm" label={t('me_money:SET-14.review')} loading={busy === r.id} disabled={!online || busy !== null} onPress={() => void openReview(r)} testID={`set18-review-${r.id}`} /> : null}
                </Stack>
              </Card>
            );
          })}
        </Stack>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  centre: { alignItems: 'center' },
  grow: { flex: 1, minWidth: 0, gap: 2 },
});
