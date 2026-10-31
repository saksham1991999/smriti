import { useAppStore } from '@smriti/app-core/react';
import { Banner, Button, Card, ChatBubble, Icon, Spinner, Text, useTheme } from '@smriti/ui-native';
import { ApiError, type TutorHelpline } from '@smriti/api-client';
import { Redirect, router, type Href } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Image, Linking, StyleSheet, TextInput, View } from 'react-native';

import type { Offer } from '../src/billing/types';
import type { PhotoResult, PickedPhoto } from '../src/platform/photos';
import { useApp, useT, useUiState } from '../src/services/context';
import { readPhotoDoubt, saveTutorCard, similarPhotoQuestions, solvePhotoDoubt, type PhotoDoubtResult, type PhotoSimilar } from '../src/services/tutor';
import { withPrices } from '../src/ui/FreeLimitSheet';
import { BackHeader, Screen } from '../src/ui/Screen';

const rupees = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

type Step = { kind: 'permission' } | { kind: 'denied' } | { kind: 'crop'; photo: PickedPhoto; key: string } | { kind: 'reading'; photo: PickedPhoto; key: string } | { kind: 'failed'; photo: PickedPhoto; key: string; code: string } | { kind: 'result'; photo: PickedPhoto; result: PhotoDoubtResult };

/**
 * Photo doubts: AI-07 teaser for free students (a Pro tool), then AI-12 camera permission, AI-16
 * capture (the system camera through `PhotoSource`), AI-17 crop (the picker's own crop) and AI-18
 * reading. Not offered to under-13s. Only the photo the student takes is sent, without EXIF.
 */
export default function PhotoDoubt() {
  const app = useApp();
  const t = useT();
  const theme = useTheme();
  useAppStore((s) => s.entitlement);
  const pricing = useUiState((s) => s.config.pricing);
  useUiState((s) => s.config.flags);
  const [step, setStep] = useState<Step>({ kind: 'permission' });
  const [offer, setOffer] = useState<Offer | null>(null);
  const [question, setQuestion] = useState('');
  const [editing, setEditing] = useState(false);
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(false);
  const [solved, setSolved] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [solveError, setSolveError] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [safety, setSafety] = useState<{ kind: string; helplines: TutorHelpline[] } | null>(null);
  const [similar, setSimilar] = useState<PhotoSimilar | null>(null);
  const [saved, setSaved] = useState(false);
  const pendingSolve = useRef<{ id: string; question: string; reveal: boolean } | null>(null);
  const child = app.isLittleLearner() || app.ageBand() === '10_12' || app.ageBand() === 'u10';
  const enabled = app.flags.get('feature.photo_doubt') === true;
  const pro = app.isPro();
  const close = () => (router.canGoBack() ? router.back() : router.replace('/tutor' as Href));

  useEffect(() => {
    if (pro || child || !enabled) return;
    void app.billing
      .offers()
      .then((o) => setOffer(o[0] ?? null))
      .catch(() => setOffer(null));
  }, [app, pro, child, enabled]);

  const take = async (from: 'camera' | 'gallery') => {
    const src = app.deps.photos;
    if (!src) return;
    let r: PhotoResult;
    try {
      r = from === 'camera' ? await src.takePhoto() : await src.choosePhoto();
    } catch {
      r = { status: 'cancelled' };
    }
    app.track('photo_doubt_step', { step: r.status === 'denied' ? 'permission_denied' : from === 'camera' ? 'capture' : 'gallery' });
    if (r.status === 'denied') setStep({ kind: 'denied' });
    else if (r.status === 'picked') setStep({ kind: 'crop', photo: r.photo, key: app.newId() });
  };
  const use = async (photo: PickedPhoto, key: string) => {
    setStep({ kind: 'reading', photo, key });
    try {
      const result = await readPhotoDoubt(app, photo, key);
      app.track('photo_doubt_step', { step: result.status === 'read' ? 'read_ok' : 'read_failed', fail_reason: result.reason ?? result.status });
      setQuestion(result.question_text ?? '');
      setAnswer('');
      setSolved(false);
      setRevealed(false);
      setSessionId(null);
      setSafety(null);
      setSimilar(null);
      setSaved(false);
      setEditing(false);
      pendingSolve.current = null;
      setStep({ kind: 'result', photo, result });
    } catch (error) {
      const code = error instanceof ApiError ? error.code : 'error';
      app.track('photo_doubt_step', { step: 'read_failed', fail_reason: code });
      setStep({ kind: 'failed', photo, key, code });
    }
  };
  const solve = async (photoId: string, reveal: boolean) => {
    const clean = question.trim();
    if (!clean || busy) return;
    setBusy(true);
    setSolveError(false);
    setSafety(null);
    const previousAnswer = answer;
    setAnswer('');
    let completed = false;
    let streamFailed = false;
    const pending = pendingSolve.current;
    const messageId = pending && pending.question === clean && pending.reveal === reveal ? pending.id : app.newId();
    pendingSolve.current = { id: messageId, question: clean, reveal };
    try {
      await solvePhotoDoubt(app, photoId, clean, reveal, reveal ? t('tutor_social:AI-19.full_solution') : clean, messageId, (event) => {
        if (event.type === 'session') setSessionId(event.sessionId);
        else if (event.type === 'delta') setAnswer((v) => v + event.text);
        else if (event.type === 'replace') setAnswer(event.text);
        else if (event.type === 'safety' && (event.kind === 'crisis' || event.kind === 'refusal')) setSafety({ kind: event.kind, helplines: event.helplines });
        else if (event.type === 'error' || event.type === 'quota_exhausted') streamFailed = true;
        else if (event.type === 'done') {
          completed = true;
          const status = event.data.status;
          if (status === 'crisis' || status === 'refused') {
            const kind = status === 'refused' ? 'refusal' : status;
            setSafety((current) => current?.kind === kind ? current : { kind, helplines: [] });
          }
          else if (status !== 'ok') streamFailed = true;
        }
      });
      if (!completed || streamFailed) { setAnswer(previousAnswer); setSolveError(true); }
      else {
        pendingSolve.current = null;
        setSolved(true);
        if (reveal) { setRevealed(true); setSaved(false); }
        app.track('photo_doubt_step', { step: 'solved' });
        void similarPhotoQuestions(app, photoId).then(setSimilar).catch(() => undefined);
      }
    } catch {
      setAnswer(previousAnswer);
      setSolveError(true);
    } finally {
      setBusy(false);
    }
  };

  // Under-13s never see the entry; a stray link goes back to the chat.
  if (child || !enabled) return <Redirect href={'/tutor' as Href} />;

  if (!pro) {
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
            <Icon name="Sparkle" color="primary" />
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

  return (
    <Screen testID="AI-16">
      <BackHeader title={t('tutor_social:AI-07.photo_title')} backLabel={t('ui:common.close')} onBack={close} />
      {step.kind === 'permission' ? (
        <View style={styles.gap} testID="AI-12">
          <Text variant="title" heading>
            {t('tutor_social:AI-12.camera_title')}
          </Text>
          <Text variant="body">{t('tutor_social:AI-12.camera_body')}</Text>
          <Text variant="caption" tone="muted">
            {t('tutor_social:AI-16.hint')}
          </Text>
          <Button label={t('tutor_social:AI-12.allow_camera')} onPress={() => void take('camera')} testID="photo-camera" />
          <Button variant="secondary" label={t('tutor_social:AI-12.camera_fallback')} onPress={() => void take('gallery')} testID="photo-gallery" />
          <Button variant="ghost" label={t('tutor_social:AI-12.not_now')} onPress={close} />
        </View>
      ) : null}
      {step.kind === 'denied' ? (
        <View style={styles.gap} testID="photo-denied">
          <Text variant="title" heading>
            {t('tutor_social:AI-12.camera_denied_title', { brand: app.appName() })}
          </Text>
          <Text variant="body">{t('tutor_social:AI-12.denied_body')}</Text>
          <Button label={t('tutor_social:AI-12.open_settings')} onPress={() => void Linking.openSettings()} />
          <Button variant="secondary" label={t('tutor_social:AI-12.camera_fallback')} onPress={() => void take('gallery')} />
        </View>
      ) : null}
      {step.kind === 'crop' || step.kind === 'reading' || step.kind === 'failed' || step.kind === 'result' ? (
        <View style={styles.gap} testID={step.kind === 'crop' ? 'AI-17' : 'AI-18'}>
          <Image source={{ uri: step.photo.uri }} accessibilityLabel={t('tutor_social:AI-18.title')} resizeMode="contain" style={[styles.photo, { aspectRatio: step.photo.width / Math.max(1, step.photo.height), borderRadius: theme.radius.card, backgroundColor: theme.colors.surfaceSunken }]} />
          {step.kind === 'crop' ? (
            <>
              <Text variant="caption" tone="muted" align="center">
                {t('tutor_social:AI-17.hint')}
              </Text>
              <View style={styles.row}>
                <Button variant="secondary" label={t('tutor_social:AI-17.retake')} onPress={() => void take('camera')} style={styles.grow} />
                <Button label={t('tutor_social:AI-17.use_photo')} onPress={() => void use(step.photo, step.key)} style={styles.grow} testID="photo-use" />
              </View>
            </>
          ) : null}
          {step.kind === 'reading' ? <Spinner label={t('tutor_social:AI-18.reading')} /> : null}
          {step.kind === 'failed' ? (
            <>
              <Banner tone="warning" icon="Warning" text={step.code === 'guardian_consent_required' ? t('auth:AUTH-18.body', { feature: t('auth:AUTH-18.feature_uploads') }) : t('tutor_social:AI-02.server_error')} testID="photo-upload-error" />
              {step.code !== 'guardian_consent_required' ? <Button label={t('tutor_social:AI-02.try_again')} onPress={() => void use(step.photo, step.key)} testID="photo-retry" /> : null}
              <Button variant="secondary" label={t('tutor_social:AI-18.retake')} onPress={() => void take('camera')} />
            </>
          ) : null}
          {step.kind === 'result' && step.result.status !== 'read' ? (
            <>
              <Banner tone="warning" icon="Warning" text={step.result.reason === 'blurry' ? t('tutor_social:AI-18.blurry') : step.result.reason === 'no_question' ? t('tutor_social:AI-18.no_question') : step.result.reason === 'multiple' ? t('tutor_social:AI-18.many_questions') : step.result.reason === 'not_study' || step.result.reason === 'personal' ? t('tutor_social:AI-18.not_study') : t('tutor_social:AI-02.server_error')} testID="photo-unavailable" />
              <Button variant="secondary" label={t('tutor_social:AI-18.retake')} onPress={() => void take('camera')} />
            </>
          ) : null}
          {step.kind === 'result' && step.result.status === 'read' ? (
            <>
              <Text variant="heading">{t('tutor_social:AI-18.confirm')}</Text>
              {editing && !solved ? <TextInput value={question} onChangeText={setQuestion} multiline maxLength={4000} accessibilityLabel={t('tutor_social:AI-18.title')} style={[styles.input, { color: theme.colors.ink, backgroundColor: theme.colors.surfaceSunken, borderRadius: theme.radius.md }]} testID="photo-question" /> : <Text variant="body">{question}</Text>}
              {!solved ? <Button variant="secondary" label={t('tutor_social:AI-18.edit')} onPress={() => setEditing((v) => !v)} disabled={busy} testID="photo-edit" /> : null}
              {safety ? <Card><Text variant="body">{t(safety.kind === 'crisis' ? 'tutor_social:AI-08.crisis_body' : 'tutor_social:AI-08.refusal')}</Text>{safety.helplines.map((h) => <Button key={`${h.name}-${h.number}`} label={t('tutor_social:AI-08.call_button', { helpline_name: h.name })} onPress={() => void Linking.openURL(`tel:${h.number.replace(/[^\d+]/g, '')}`)} />)}{safety.kind === 'crisis' ? <Text variant="label">{t('tutor_social:AI-08.trusted_person')}</Text> : null}</Card> : answer ? <ChatBubble role="tutor" text={answer} authorName="" streaming={busy} showAiLabel={!busy} testID="photo-answer" /> : null}
              {busy ? <Spinner label={t('tutor_social:AI-02.thinking', { pet_name: '' })} /> : null}
              {solveError ? <Banner tone="warning" icon="Warning" text={t('tutor_social:AI-02.server_error')} testID="photo-solve-error" /> : null}
              {!solved ? <Button label={t('tutor_social:AI-18.solve')} onPress={() => void solve(step.result.id, false)} disabled={busy || !question.trim()} testID="photo-solve" /> : null}
              {solved && !revealed && !safety ? <Button label={t('tutor_social:AI-19.full_solution')} onPress={() => void solve(step.result.id, true)} disabled={busy} testID="photo-reveal" /> : null}
              {sessionId && !busy ? <Button variant="secondary" label={t('tutor_social:AI-19.follow_up')} onPress={() => router.replace({ pathname: '/tutor', params: { session: sessionId } })} testID="photo-follow-up" /> : null}
              {solved && !safety && answer && !busy ? <Button variant="ghost" label={saved ? t('tutor_social:AI-04.saved_state') : t('tutor_social:AI-02.save_as_flashcard')} disabled={saved} onPress={() => void saveTutorCard(app, question, answer).then(() => setSaved(true)).catch(() => setSolveError(true))} testID="photo-save" /> : null}
              {solved && !safety && similar?.question_ids.length ? <Button variant="secondary" label={t('tutor_social:AI-19.similar')} onPress={() => { app.track('photo_doubt_similar_opened', { count: similar.question_ids.length }); router.push({ pathname: '/drill', params: { questions: similar.question_ids.join(','), source: 'photo_doubt' } }); }} testID="photo-similar" /> : null}
            </>
          ) : null}
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: 12 },
  row: { flexDirection: 'row', gap: 12 },
  grow: { flex: 1 },
  photo: { width: '100%' },
  input: { minHeight: 100, padding: 12, textAlignVertical: 'top' },
});
