import { useAppStore } from '@smriti/app-core/react';
import { PhotoDoubtSession, photoDoubtGate, type PhotoDoubtBlock, type PhotoDoubtState } from '@smriti/app-core';
import type { MessageKey } from '@smriti/i18n';
import { Banner, Button, Card, ChatBubble, Icon, Spinner, Text, TextField, useTheme } from '@smriti/ui-native';
import { useQuery } from '@tanstack/react-query';
import { Redirect, router, type Href } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Image, Linking, Platform, StyleSheet, View } from 'react-native';

import type { Offer } from '../src/billing/types';
import { askHref, loadMyConsent } from '../src/features/guardian/services';
import { guardianKeys } from '../src/features/guardian/ui';
import { clearQueuedPhoto, queuedPhoto, queuePhoto } from '../src/features/photodoubt/queue';
import { photoDoubtPort } from '../src/features/photodoubt/session';
import { CrisisCard } from '../src/features/roleplay/RolePlayView';
import type { PhotoResult, PickedPhoto } from '../src/platform/photos';
import { useApp, useT, useUiState } from '../src/services/context';
import { saveTutorCard } from '../src/services/tutor';
import { withPrices } from '../src/ui/FreeLimitSheet';
import { BackHeader, Screen } from '../src/ui/Screen';
import { useOnline } from '../src/ui/hooks';

const rupees = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const pending = (k: string) => `tutor_social:${k}` as MessageKey;
const REASON: Record<string, MessageKey> = {
  blurry: 'tutor_social:AI-18.blurry',
  no_question: 'tutor_social:AI-18.no_question',
  multiple: 'tutor_social:AI-18.many_questions',
  not_study: 'tutor_social:AI-18.not_study',
  personal: 'tutor_social:AI-18.not_study',
};

/**
 * Photo doubts, AI-07 and AI-12 to AI-19, on app-core's `PhotoDoubtSession` (contract
 * docs/contracts/photo-doubt.md). The gate runs first: under 13 never sees it, free students get
 * the AI-07 teaser (paywall), and a minor without the guardian's `uploads` scope is sent to
 * AUTH-18. A photo taken offline waits in the documents folder and is sent when the phone is
 * online again (while this screen is open). Only the photo the student takes is sent, without EXIF.
 */
export default function PhotoDoubt() {
  const app = useApp();
  const t = useT();
  const theme = useTheme();
  useAppStore((s) => s.entitlement);
  const pricing = useUiState((s) => s.config.pricing);
  useUiState((s) => s.config.flags);
  const online = useOnline();
  // The caller's guardian consent, guests included (the upload checks it again).
  const consent = useQuery({ queryKey: guardianKeys.consent, retry: false, staleTime: 15_000, queryFn: () => loadMyConsent(app) });
  const [state, setState] = useState<PhotoDoubtState | null>(null);
  const [photo, setPhoto] = useState<PickedPhoto | null>(null);
  const [denied, setDenied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const [offer, setOffer] = useState<Offer | null>(null);
  /** The queued photo's key, used once for its upload so a resend is still one upload. */
  const nextKey = useRef<string | null>(null);
  const session = useRef<PhotoDoubtSession<PickedPhoto, AbortSignal> | null>(null);
  if (!session.current) {
    session.current = new PhotoDoubtSession<PickedPhoto, AbortSignal>({
      port: photoDoubtPort(app),
      newId: () => {
        const k = nextKey.current ?? app.newId();
        nextKey.current = null;
        return k;
      },
      online: app.deps.network.isOnline(),
      queueable: Platform.OS !== 'web',
      exam: app.examProfileId(),
      revealText: t('tutor_social:AI-19.full_solution'),
      abortController: () => new AbortController(),
      onChange: setState,
      onEvent: (e) => app.track(e.name, e.props),
    });
  }
  const pd = session.current;
  const s = state ?? pd.state;

  const enabled = app.flags.get('feature.photo_doubt') === true;
  const pro = app.isPro();
  const c = consent.data;
  // Unknown age counts as a minor: the guardian check then decides.
  const band = c?.age_band ?? app.ageBand() ?? '13_17';
  const child = app.isLittleLearner() || band === 'u10' || band === '10_12';
  const gate: PhotoDoubtBlock | null = photoDoubtGate({ isPro: pro, ageBand: band, consentScopes: c ? (c.state === 'not_required' ? ['uploads'] : c.scopes) : null });
  const waitingForConsent = gate?.code === 'guardian_consent_required' && consent.isLoading;
  const close = () => (router.canGoBack() ? router.back() : router.replace('/tutor' as Href));

  useEffect(() => {
    if (pro || child || !enabled) return;
    void app.billing
      .offers()
      .then((o) => setOffer(o[0] ?? null))
      .catch(() => setOffer(null));
  }, [app, pro, child, enabled]);

  // A photo queued earlier (maybe before a restart): send it now, or wait for the network.
  const ready = enabled && !gate;
  useEffect(() => {
    if (!ready) return;
    void queuedPhoto(app).then((q) => {
      if (!q || pd.state.phase !== 'idle') return;
      // Another learner's photo (they signed out before it was sent) is deleted, never sent.
      if (q.userId !== (app.store.getState().session.userId ?? null)) return void clearQueuedPhoto(app);
      nextKey.current = q.key;
      setPhoto(q.photo);
      pd.pick();
      pd.picked(q.photo);
      void pd.use();
    });
  }, [app, pd, ready]);

  // Leaving the screen stops a running solve stream.
  useEffect(() => () => pd.dispose(), [pd]);

  // The network came back: send the waiting photo.
  useEffect(() => {
    pd.setOnline(online);
    if (online && pd.state.phase === 'offline') void pd.retry();
  }, [online, pd]);

  // Offline: keep the photo; once the server has it, forget the copy.
  useEffect(() => {
    if (s.phase === 'offline' && pd.pendingPhoto && s.uploadKey) void queuePhoto(app, pd.pendingPhoto, s.uploadKey);
    if (s.phase === 'confirm' || s.phase === 'unreadable' || s.phase === 'blocked') void clearQueuedPhoto(app);
  }, [app, pd, s.phase, s.uploadKey]);

  const take = async (from: 'camera' | 'gallery') => {
    const src = app.deps.photos;
    if (!src) return;
    pd.pick();
    setSaved(false);
    setEditing(false);
    let r: PhotoResult;
    try {
      r = from === 'camera' ? await src.takePhoto() : await src.choosePhoto();
    } catch {
      r = { status: 'cancelled' };
    }
    app.track('photo_doubt_step', { step: r.status === 'denied' ? 'permission_denied' : from === 'camera' ? 'capture' : 'gallery' });
    setDenied(r.status === 'denied');
    if (r.status === 'picked') {
      setPhoto(r.photo);
      pd.picked(r.photo);
    } else pd.cancel();
  };
  const retake = () => {
    void clearQueuedPhoto(app);
    void take('camera');
  };

  // Under-13s never see the entry; a stray link goes back to the chat.
  if (child || !enabled) return <Redirect href={'/tutor' as Href} />;

  if (gate?.code === 'pro_required') {
    const intro = rupees(offer?.introPricePaise ?? pricing.intro_paise);
    const monthly = rupees(offer?.pricePaise ?? pricing.monthly_paise);
    return (
      <Screen
        testID="AI-07"
        footer={
          <View style={styles.gap}>
            <Button label={t('tutor_social:AI-07.primary')} onPress={() => router.push({ pathname: '/paywall', params: { from: 'photo_doubt' } })} testID="teaser-pro" />
            <Button variant="ghost" label={t('tutor_social:AI-07.secondary')} onPress={close} testID="teaser-not-now" />
          </View>
        }
      >
        <BackHeader title={t('tutor_social:AI-07.photo_title')} backLabel={t('ui:common.close')} onBack={close} />
        <Card tone="tint">
          <View style={styles.gap}>
            <Icon name="Camera" color="primary" />
            <Text variant="title" heading>
              {t('tutor_social:AI-07.photo_title')}
            </Text>
            <Text variant="body">{t('tutor_social:AI-07.photo_body')}</Text>
          </View>
        </Card>
        {offer?.introEligible ? (
          <Text variant="caption" tone="muted" align="center" testID="teaser-price">
            {withPrices(t('tutor_social:AI-07.price_line'), intro, monthly)}
          </Text>
        ) : null}
      </Screen>
    );
  }

  const block = s.phase === 'blocked' ? s.block : gate;
  const consentBlock = block?.code === 'guardian_consent_required';

  return (
    <Screen testID="AI-16">
      <BackHeader title={t('tutor_social:AI-07.photo_title')} backLabel={t('ui:common.close')} onBack={close} />

      {waitingForConsent ? <Spinner label={t('ui:common.loading')} /> : null}

      {consentBlock && !waitingForConsent ? (
        <View style={styles.gap} testID="photo-consent">
          <Banner tone="info" icon="ShieldCheck" text={t('auth:AUTH-18.body', { feature: t('auth:AUTH-18.feature_uploads') })} testID="photo-upload-error" />
          <Button label={t('auth:AUTH-18.title')} onPress={() => router.push(askHref('uploads', '/photo-doubt') as Href)} testID="photo-ask-grown-up" />
        </View>
      ) : null}
      {block?.code === 'quota_exhausted' ? <Banner tone="info" text={t('tutor_social:AI-06.pro_fair_use_variant_body')} testID="photo-quota" /> : null}
      {block?.code === 'pro_required' && s.phase === 'blocked' ? (
        <Button label={t('tutor_social:AI-07.primary')} onPress={() => router.push({ pathname: '/paywall', params: { from: 'photo_doubt' } })} testID="teaser-pro" />
      ) : null}

      {!block && (s.phase === 'idle' || s.phase === 'picking') ? (
        denied ? (
          <View style={styles.gap} testID="photo-denied">
            <Text variant="title" heading>
              {t('tutor_social:AI-12.camera_denied_title', { brand: app.appName() })}
            </Text>
            <Text variant="body">{t('tutor_social:AI-12.denied_body')}</Text>
            <Button label={t('tutor_social:AI-12.open_settings')} onPress={() => void Linking.openSettings()} />
            <Button variant="secondary" label={t('tutor_social:AI-12.camera_fallback')} onPress={() => void take('gallery')} testID="photo-gallery" />
          </View>
        ) : (
          <View style={styles.gap} testID="AI-12">
            <Text variant="title" heading>
              {t('tutor_social:AI-12.camera_title')}
            </Text>
            <Text variant="body">{t('tutor_social:AI-12.camera_body')}</Text>
            <Text variant="caption" tone="muted">
              {t('tutor_social:AI-16.hint')}
            </Text>
            <Button label={t('tutor_social:AI-12.allow_camera')} icon="Camera" onPress={() => void take('camera')} testID="photo-camera" />
            <Button variant="secondary" label={t('tutor_social:AI-12.camera_fallback')} onPress={() => void take('gallery')} testID="photo-gallery" />
            <Button variant="ghost" label={t('tutor_social:AI-12.not_now')} onPress={close} />
          </View>
        )
      ) : null}

      {photo && !consentBlock && s.phase !== 'idle' && s.phase !== 'picking' ? (
        <View style={styles.gap} testID={s.phase === 'cropping' ? 'AI-17' : s.phase === 'offline' ? 'photo-queued' : s.phase === 'confirm' || s.phase === 'unreadable' || s.phase === 'uploading' ? 'AI-18' : 'AI-19'}>
          <Image
            source={{ uri: photo.uri }}
            accessibilityLabel={t(pending('AI-18.photo_alt'))}
            resizeMode="contain"
            style={[styles.photo, { aspectRatio: photo.width / Math.max(1, photo.height), borderRadius: theme.radius.card, backgroundColor: theme.colors.surfaceSunken }]}
          />

          {s.phase === 'cropping' ? (
            <>
              <Text variant="caption" tone="muted" align="center">
                {t('tutor_social:AI-17.hint')}
              </Text>
              <View style={styles.row}>
                <Button variant="secondary" label={t('tutor_social:AI-17.retake')} onPress={retake} style={styles.grow} testID="photo-retake" />
                <Button label={t('tutor_social:AI-17.use_photo')} onPress={() => void pd.use()} style={styles.grow} testID="photo-use" />
              </View>
            </>
          ) : null}

          {s.phase === 'offline' ? (
            <View style={styles.row} accessibilityLiveRegion="polite" testID="photo-offline">
              <Icon name="CloudSlash" color="inkMuted" />
              <View style={styles.grow}>
                <Text variant="label">{t(pending('AI-18.queued_row'))}</Text>
                <Text variant="body" tone="muted">
                  {t('tutor_social:AI-18.queued_offline')}
                </Text>
              </View>
            </View>
          ) : null}

          {s.phase === 'uploading' ? (
            <View accessibilityLiveRegion="polite">
              <Spinner label={t('tutor_social:AI-18.reading')} />
            </View>
          ) : null}

          {s.phase === 'unreadable' ? (
            <>
              <Banner tone="warning" icon="Warning" text={t(REASON[s.unreadable?.reason ?? ''] ?? 'tutor_social:AI-18.no_question')} testID="photo-unavailable" />
              <Button label={t('tutor_social:AI-18.retake')} onPress={retake} testID="photo-retake" />
            </>
          ) : null}

          {s.phase === 'error' ? (
            <>
              <Banner tone="warning" icon="Warning" text={t('tutor_social:AI-02.server_error')} testID={s.error?.step === 'upload' ? 'photo-upload-error' : 'photo-solve-error'} />
              <Button label={t('tutor_social:AI-02.try_again')} onPress={() => void pd.retry()} testID="photo-retry" />
              <Button variant="secondary" label={t('tutor_social:AI-18.retake')} onPress={retake} />
            </>
          ) : null}

          {s.photoId && s.phase !== 'unreadable' && s.phase !== 'uploading' && !(s.phase === 'error' && s.error?.step === 'upload') ? (
            <>
              <Text variant="heading" heading>
                {s.phase === 'confirm' ? t('tutor_social:AI-18.confirm') : t('tutor_social:AI-18.title')}
              </Text>
              {editing && s.phase === 'confirm' ? (
                <TextField label={t(pending('AI-18.question_label'))} value={s.questionText} onChange={(v) => pd.edit(v)} multiline maxLength={4000} testID="photo-question" />
              ) : (
                <Text variant="body">{s.questionText}</Text>
              )}
              {s.phase === 'confirm' ? (
                <View style={styles.row}>
                  <Button variant="secondary" label={t('tutor_social:AI-18.edit')} onPress={() => setEditing((v) => !v)} style={styles.grow} testID="photo-edit" />
                  <Button label={t('tutor_social:AI-18.solve')} onPress={() => void pd.solve(false)} disabled={!s.questionText.trim()} style={styles.grow} testID="photo-solve" />
                </View>
              ) : null}
            </>
          ) : null}

          {s.phase === 'safety' && s.safety ? (
            s.safety.kind === 'crisis' ? (
              <CrisisCard helplines={s.safety.helplines} petName="" />
            ) : (
              <Card testID="photo-refusal">
                <Text variant="body">{t('tutor_social:AI-08.refusal')}</Text>
              </Card>
            )
          ) : null}

          {s.answer && s.phase !== 'safety' ? <ChatBubble role="tutor" text={s.answer} authorName="" streaming={s.phase === 'streaming' || s.phase === 'solving'} showAiLabel={s.phase === 'done'} testID="photo-answer" /> : null}
          {s.phase === 'solving' ? (
            <View accessibilityLiveRegion="polite">
              <Spinner label={t('tutor_social:AI-02.thinking', { pet_name: '' })} />
            </View>
          ) : null}

          {s.phase === 'done' ? (
            <View style={styles.gap}>
              {!s.revealed ? <Button label={t('tutor_social:AI-19.full_solution')} onPress={() => void pd.solve(true)} testID="photo-reveal" /> : null}
              {s.similar.concepts.length ? (
                <Text variant="caption" tone="muted" testID="photo-concepts">
                  {`${t('tutor_social:AI-19.concepts')}: ${s.similar.concepts.map((x) => x.name[app.ui.getState().locale] ?? x.name.en ?? x.id).join(', ')}`}
                </Text>
              ) : null}
              {s.similar.status === 'ready' && s.similar.questionIds.length ? (
                <Button
                  variant="secondary"
                  label={t(pending('AI-19.similar_n'), { n: s.similar.questionIds.length })}
                  onPress={() => {
                    app.track('photo_doubt_similar_opened', { count: s.similar.questionIds.length });
                    router.push({ pathname: '/drill', params: { questions: s.similar.questionIds.join(','), source: 'photo_doubt' } });
                  }}
                  testID="photo-similar"
                />
              ) : null}
              <Button
                variant="ghost"
                label={saved ? t('tutor_social:AI-04.saved_state') : t('tutor_social:AI-02.save_as_flashcard')}
                disabled={saved}
                onPress={() => void saveTutorCard(app, s.questionText, s.answer).then(() => setSaved(true))}
                testID="photo-save"
              />
            </View>
          ) : null}

          {s.sessionId && (s.phase === 'done' || s.phase === 'safety') ? (
            <Button variant="secondary" label={t('tutor_social:AI-19.follow_up')} onPress={() => router.replace({ pathname: '/tutor', params: { session: s.sessionId! } })} testID="photo-follow-up" />
          ) : null}
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  grow: { flex: 1 },
  photo: { width: '100%' },
});
