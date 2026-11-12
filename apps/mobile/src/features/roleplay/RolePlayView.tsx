import type { MessageKey } from '@smriti/i18n';
import { RolePlaySession, rolePlayControls, type RolePlaySlotProps, type RolePlayState } from '@smriti/lesson-core';
import { usePlayer } from '@smriti/lesson-player-native';
import { useAppStore } from '@smriti/app-core/react';
import { Banner, Button, Card, ChatBubble, ChatInput, Icon, IconButton, OptionCard, PetLine, Text, useUI } from '@smriti/ui-native';
import { router, type Href } from 'expo-router';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Image, Linking, StyleSheet, View } from 'react-native';

import type { Recording } from '../../platform/audio';
import type { SmritiApp } from '../../services/app';
import { useApp, useT } from '../../services/context';
import { speechFor, transcribe } from '../speech/speech';
import { markRevisit, rolePlayPort } from './port';

const pending = (k: string) => `tutor_social:${k}` as MessageKey;
/** The input row lines up with the chat column, not 12 px inside it. */
const INPUT_ALIGN = { paddingHorizontal: 0 };
/** Set once the first-time demo has shown (X19); the "?" button replays it. */
const DEMO_KEY = 'roleplay.demo_seen.v1';
/** A spoken reply is one turn (at most 500 characters), so a minute is plenty. */
const MIC_MAX_SECONDS = 60;
type Mic = 'idle' | 'recording' | 'sending' | 'denied' | 'failed';

/** The player's `renderRolePlay`. Under 10 there is no role play (the API refuses it too): null. */
export function renderRolePlay(app: SmritiApp, props: RolePlaySlotProps): ReactNode {
  return app.ageBand() === 'u10' ? null : <RolePlayView {...props} />;
}

/**
 * AI-21 role play, hosted in place on the LES-01.16 card (the player's `renderRolePlay`). The
 * state machine is lesson-core's `RolePlaySession`; this view only draws it. Under-13s and little
 * learners get the suggested replies only. Offline and at a daily cap the opening line and the replies show
 * read-only, and leaving marks the card "to revisit".
 *
 * Mic (13 and over, with `feature.voice_tutor`, online): Pro records a reply, `/v1/speech/dictation`
 * writes it down and it is sent as the learner's turn (`via: voice`); a free learner goes to the
 * paywall. A refused mic permission hides the mic and leaves the chips and the text field.
 */
export function RolePlayView({ card, locale, online, onComplete, onSkip }: RolePlaySlotProps) {
  const app = useApp();
  const t = useT();
  const { bundle, resolveMedia } = usePlayer();
  const pet = useAppStore((s) => s.pet);
  const band = app.ageBand();
  const [state, setState] = useState<RolePlayState | null>(null);
  const [draft, setDraft] = useState('');
  const [demo, setDemo] = useState(false);
  const [demoRun, setDemoRun] = useState(0);
  const [mic, setMic] = useState<Mic>('idle');
  const recording = useRef<Recording | null>(null);
  const session = useRef<RolePlaySession | null>(null);
  if (!session.current) {
    session.current = new RolePlaySession({
      card,
      locale,
      online,
      repliesOnly: band === 'u10' || band === '10_12' || app.isLittleLearner(),
      port: rolePlayPort(app),
      newId: app.newId,
      onChange: setState,
      onEvent: (e) => app.track(e.name, e.props as never),
    });
  }
  const rp = session.current;
  const s = state ?? rp.state;
  const c = rolePlayControls(s);

  useEffect(() => {
    void rp.dispatch({ type: 'online', online });
  }, [rp, online]);

  // First use: the demo shows once by itself.
  useEffect(() => {
    void app.deps.stores.kv
      .get(DEMO_KEY)
      .then((seen) => {
        if (seen) return;
        setDemo(true);
        return app.deps.stores.kv.set(DEMO_KEY, '1');
      })
      .catch(() => undefined);
  }, [app]);

  // Leaving mid-recording throws the recording away.
  useEffect(() => () => recording.current?.cancel(), []);

  // Leaving the card: the lesson moves on. A skip is never a miss; offline and capped ones get revisited.
  useEffect(() => {
    if (!s.result) return;
    void (async () => {
      if (s.revisit) await markRevisit(app, card.id);
      if (s.result === 'completed') onComplete();
      else onSkip();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.result]);

  const name = card.character.name;
  const portrait = bundle.media[card.character.portrait];
  const portraitSrc = portrait?.status === 'ready' && portrait.url ? resolveMedia(portrait.url) : undefined;
  const send = (input: { replyIndex: number } | { text: string }) => {
    setDemo(false);
    setMic((m) => (m === 'failed' ? 'idle' : m));
    void rp.send(input);
  };
  const speech = speechFor(app);
  const micShown = c.text && online && mic !== 'denied' && speech.in.available && app.flags.get('feature.voice_tutor') === true;
  const pro = app.isPro();

  // The input row went away (a chip was sent, offline, the chat ended): drop an open recording.
  useEffect(() => {
    if (micShown || !recording.current) return;
    recording.current.cancel();
    recording.current = null;
    setMic('idle');
  }, [micShown]);

  const onMic = async () => {
    if (!pro) {
      router.push({ pathname: '/paywall', params: { from: 'tutor_voice' } } as unknown as Href);
      return;
    }
    const rec = recording.current;
    if (rec) {
      recording.current = null;
      setMic('sending');
      // A recorder or network that throws must not leave the mic stuck on "sending".
      const out = await rec
        .stop()
        .then((audio) => (audio ? transcribe(app, audio) : ({ kind: 'failed' } as const)))
        .catch(() => ({ kind: 'failed' }) as const);
      if (out.kind !== 'text') return setMic('failed');
      setMic('idle');
      setDemo(false);
      const text = out.text.slice(0, 500);
      const st = await rp.send({ text, via: 'voice' });
      // A refused or failed turn keeps the words in the field, so nothing said is lost.
      if (st.inputError || st.phase === 'error' || st.phase === 'blocked') setDraft(text);
      return;
    }
    const started = await speech.in.start(MIC_MAX_SECONDS);
    if (!started) return setMic('denied');
    recording.current = started;
    setMic('recording');
  };
  const met = s.goals.filter((g) => g.met).length;
  const readOnly = s.phase === 'offline' || s.phase === 'blocked';
  const blockLine =
    s.block?.code === 'roleplay_daily_cap'
      ? t(s.block.under13 ? 'tutor_social:AI-21.daily_cap_under_13' : 'tutor_social:AI-21.daily_cap_free_13')
      : s.block
        ? t(pending('AI-21.unavailable'))
        : null;

  return (
    <View style={styles.stack} testID="AI-21">
      <View style={styles.header}>
        {portraitSrc ? <Image source={portraitSrc} style={styles.portrait} accessibilityLabel={portrait?.alt ?? name} /> : null}
        <View style={styles.grow}>
          <Text variant="heading" heading>
            {name}
          </Text>
          <Text variant="caption" tone="muted">
            {[card.character.era, t('tutor_social:AI-21.ai_label')].filter(Boolean).join(' · ')}
          </Text>
        </View>
        <IconButton
          icon="Question"
          label={t('tutor_social:AI-21.demo_title')}
          onPress={() => {
            setDemoRun((n) => n + 1);
            setDemo(true);
          }}
          testID="roleplay-demo-replay"
        />
      </View>

      {demo ? <RolePlayDemo key={demoRun} onSkip={() => setDemo(false)} /> : null}

      {s.goals.length ? (
        <Card tone="tint" testID="roleplay-goals">
          <View style={styles.stackTight}>
            <View style={styles.row}>
              <Text variant="label" style={styles.grow}>
                {t('tutor_social:AI-21.goals_header')}
              </Text>
              <Text variant="caption" tone="muted" numeric>
                {t(pending('AI-21.goals_progress'), { met, total: s.goals.length })}
              </Text>
            </View>
            {s.goals.map((g, i) => (
              <View key={i} style={styles.row} accessible accessibilityRole="checkbox" accessibilityState={{ checked: g.met }} accessibilityLabel={g.text}>
                <Icon name={g.met ? 'CheckCircle' : 'Circle'} weight={g.met ? 'fill' : 'regular'} color={g.met ? 'successText' : 'inkMuted'} />
                <Text variant="body" style={styles.grow}>
                  {g.text}
                </Text>
              </View>
            ))}
          </View>
        </Card>
      ) : null}

      {/* Character replies are announced as they arrive (the bubbles themselves stay quiet). */}
      <View style={styles.stack} accessibilityLiveRegion="polite" testID="roleplay-messages">
        {s.messages.map((m) =>
          m.role === 'character' ? (
            <ChatBubble key={m.id} role="tutor" authorName={name} showAiLabel={false} live={false}>
              <Text accessibilityLabel={`${t(pending('AI-21.says'), { name })}: ${m.text}`}>{m.text}</Text>
            </ChatBubble>
          ) : (
            <ChatBubble key={m.id} role="student" text={m.text} />
          ),
        )}
        {s.pending ? <ChatBubble role="student" text={s.pending.text} testID="roleplay-pending" /> : null}
        {s.phase === 'sending' || s.phase === 'wrapping' ? <ChatBubble role="tutor" authorName={name} streaming showAiLabel={false} testID="roleplay-typing" /> : null}
      </View>

      {s.phase === 'step_out' ? (
        <View style={styles.stackTight} testID="roleplay-step-out">
          {pet ? (
            <PetLine pet={{ species: pet.species === 'dog' ? 'dog' : 'cat', mood: 'thinking' }} petName={pet.name} text={t('tutor_social:AI-21.step_out_pet_line')} />
          ) : (
            <Text variant="caption" tone="muted" align="center">
              {t('tutor_social:AI-21.step_out_pet_line')}
            </Text>
          )}
        </View>
      ) : null}

      {s.phase === 'crisis' ? <CrisisCard helplines={s.helplines} petName={pet?.name ?? ''} /> : null}

      {s.phase === 'ended' && s.summary ? (
        <Card tone="sunken" testID="roleplay-summary">
          <View style={styles.stackTight}>
            {s.endReason === 'turn_cap' ? <Text variant="body">{t('tutor_social:AI-21.turn_cap', { character_name: name })}</Text> : null}
            <Text variant="heading" heading>
              {t('tutor_social:AI-21.summary_title')}
            </Text>
            {s.summary.foundOut.map((f, i) => (
              <View key={i} style={styles.row}>
                <Icon name="Check" color="successText" />
                <Text variant="body" style={styles.grow}>
                  {f}
                </Text>
              </View>
            ))}
            {s.summary.concepts.length ? (
              <Text variant="caption" tone="muted">
                {`${t('tutor_social:AI-19.concepts')}: ${s.summary.concepts.map((x) => x.name).join(', ')}`}
              </Text>
            ) : null}
          </View>
        </Card>
      ) : null}

      {s.phase === 'offline' ? <Banner tone="offline" text={t('tutor_social:AI-21.offline')} testID="roleplay-offline" /> : null}
      {blockLine ? <Banner tone="info" text={blockLine} testID="roleplay-blocked" /> : null}
      {s.phase === 'error' ? (
        <View style={styles.row} accessibilityLiveRegion="polite" testID="roleplay-error">
          <Icon name="WarningCircle" color="errorText" />
          <Text variant="label" tone="error" style={styles.grow}>
            {t(pending('AI-21.error'))}
          </Text>
        </View>
      ) : null}

      {/* Suggested replies are the only way under-13s answer, so each one wraps in full. Read-only
          (offline, capped) they are plain text on a sunken card, not controls. */}
      {c.replies || readOnly ? (
        <View style={styles.stackTight} testID="roleplay-replies">
          {s.replies.map((r) =>
            readOnly ? (
              <Card key={r.index} tone="sunken" testID={`roleplay-reply-${r.index}`}>
                <Text variant="body">{r.text}</Text>
              </Card>
            ) : (
              <OptionCard key={r.index} kind="choice" label={r.text} onPress={() => send({ replyIndex: r.index })} testID={`roleplay-reply-${r.index}`} />
            ),
          )}
        </View>
      ) : null}

      {s.inputError ? (
        <View accessibilityLiveRegion="polite" testID="roleplay-input-error">
          <Text variant="caption" tone="error">
            {t('tutor_social:AI-02.server_error')}
          </Text>
        </View>
      ) : null}

      {c.text ? (
        <ChatInput
          value={draft}
          onChange={setDraft}
          onSend={() => {
            if (!draft.trim()) return;
            setDemo(false);
            setMic((m) => (m === 'failed' ? 'idle' : m));
            // The draft stays until the turn is taken (a refused or failed send keeps it).
            void rp.send({ text: draft }).then((st) => {
              if (!st.inputError && st.phase !== 'error' && st.phase !== 'blocked') setDraft('');
            });
          }}
          label={t('tutor_social:AI-21.input_placeholder')}
          placeholder={t('tutor_social:AI-21.input_placeholder')}
          maxLength={500}
          // An inline object: on web a StyleSheet class loses to the component's own inline padding.
          style={INPUT_ALIGN}
          trailing={
            micShown ? (
              <IconButton
                icon={mic === 'recording' ? 'Stop' : 'Microphone'}
                variant={mic === 'recording' ? 'primary' : 'filled'}
                size={48}
                label={mic === 'recording' ? t(pending('AI-21.mic_stop')) : pro ? t(pending('AI-21.mic')) : t(pending('AI-21.mic_pro'))}
                disabled={mic === 'sending'}
                onPress={() => void onMic()}
                testID="roleplay-mic"
              />
            ) : undefined
          }
          testID="roleplay-input"
        />
      ) : null}

      {mic === 'recording' || mic === 'sending' || mic === 'failed' ? (
        <View accessibilityLiveRegion="polite" testID="roleplay-mic-status">
          <Text variant="caption" tone={mic === 'failed' ? 'error' : 'muted'}>
            {mic === 'recording' ? t('tutor_social:AI-14.listening') : mic === 'sending' ? t('tutor_social:AI-10.transcribing') : t('tutor_social:AI-10.transcribe_failed')}
          </Text>
        </View>
      ) : null}
      {mic === 'denied' && c.text ? (
        <Banner
          tone="info"
          icon="MicrophoneSlash"
          text={`${t('tutor_social:AI-12.mic_denied_title')}. ${t('tutor_social:AI-12.denied_body')}`}
          action={{ label: t('tutor_social:AI-12.open_settings'), onPress: () => void Linking.openSettings() }}
          testID="roleplay-mic-denied"
        />
      ) : null}

      {/* [Continue] is the main action and comes first; beside it, the other ways on are ghost buttons. */}
      <View style={styles.stackTight}>
        {c.continue ? <Button label={t('tutor_social:AI-21.continue')} onPress={() => void rp.dispatch({ type: 'continue' })} testID="roleplay-continue" /> : null}
        {c.retry ? <Button variant={c.continue ? 'ghost' : 'primary'} label={t('memory_labs:LAB-05.try_again')} onPress={() => void rp.dispatch({ type: 'retry' })} testID="roleplay-retry" /> : null}
        {c.backToStory ? <Button variant={c.continue ? 'ghost' : 'secondary'} label={t('tutor_social:AI-21.step_back_in')} onPress={() => void rp.dispatch({ type: 'back_to_story' })} testID="roleplay-back" /> : null}
        {c.wrapUp ? <Button variant="ghost" label={t('tutor_social:AI-21.wrap_up')} onPress={() => void rp.dispatch({ type: 'wrap_up' })} testID="roleplay-wrap-up" /> : null}
        {c.skip && !(s.phase === 'blocked') ? (
          <Button
            variant="ghost"
            label={s.phase === 'offline' ? t('tutor_social:AI-21.skip_for_now') : t('tutor_social:AI-21.skip')}
            onPress={() => void rp.dispatch({ type: 'skip' })}
            testID="roleplay-skip"
          />
        ) : null}
      </View>
    </View>
  );
}

/**
 * X19 first-time demo, about 10 seconds: a reply card gets tapped, then a goal gets its tick.
 * Everything is on screen from the start; only the two states change. Reduced motion shows the
 * end state at once.
 */
function RolePlayDemo({ onSkip }: { onSkip: () => void }) {
  const t = useT();
  const { reducedMotion } = useUI();
  const [step, setStep] = useState(reducedMotion ? 2 : 0);
  useEffect(() => {
    if (reducedMotion) return setStep(2);
    const tapped = setTimeout(() => setStep(1), 1500);
    const met = setTimeout(() => setStep(2), 3500);
    return () => {
      clearTimeout(tapped);
      clearTimeout(met);
    };
  }, [reducedMotion]);
  return (
    <Card tone="sunken" testID="roleplay-demo">
      <View style={styles.stackTight}>
        <Text variant="heading" heading>
          {t('tutor_social:AI-21.demo_title')}
        </Text>
        <Text variant="body">{t(pending('AI-21.demo_reply'))}</Text>
        {/* The sample reply and goal only illustrate the sentences above: hidden from screen readers, not tappable. */}
        <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <OptionCard kind="choice" state={step >= 1 ? 'selected' : 'idle'} label={t(pending('AI-21.demo_sample_reply'))} />
        </View>
        <Text variant="body">{t(pending('AI-21.demo_goal'))}</Text>
        <View style={styles.row} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Icon name={step >= 2 ? 'CheckCircle' : 'Circle'} weight={step >= 2 ? 'fill' : 'regular'} color={step >= 2 ? 'successText' : 'inkMuted'} />
          <Text variant="body" style={styles.grow}>
            {t(pending('AI-21.demo_sample_goal'))}
          </Text>
        </View>
        <Button variant="ghost" size="sm" label={t('tutor_social:AI-21.skip')} accessibilityLabel={t(pending('AI-21.demo_skip'))} onPress={onSkip} testID="roleplay-demo-skip" />
      </View>
    </Card>
  );
}

/** AI-08 crisis support inside a role play or a photo doubt. Every number comes from the server (`helplines`). */
export function CrisisCard({ helplines, petName }: { helplines: readonly Record<string, unknown>[]; petName: string }) {
  const t = useT();
  const rows = helplines.map((h) => ({ kind: String(h.kind ?? ''), name: String(h.name ?? ''), number: String(h.number ?? '') })).filter((h) => h.number);
  const emergency = rows.find((h) => h.kind === 'emergency');
  return (
    <Card outlined testID="roleplay-crisis">
      <View style={styles.stack}>
        <Text variant="heading">{t('tutor_social:AI-08.crisis_title')}</Text>
        <Text variant="body">{t('tutor_social:AI-08.crisis_body')}</Text>
        {rows
          .filter((h) => h !== emergency)
          .map((h) => (
            <Button key={`${h.name}-${h.number}`} variant="secondary" label={t('tutor_social:AI-08.call_button', { helpline_name: h.name })} onPress={() => void Linking.openURL(`tel:${h.number.replace(/[^\d+]/g, '')}`)} />
          ))}
        {emergency ? <Text variant="label">{t('tutor_social:AI-08.danger_line', { emergency_number: emergency.number })}</Text> : null}
        <Text variant="label">{t('tutor_social:AI-08.trusted_person')}</Text>
        <Text variant="body" tone="muted">
          {t('tutor_social:AI-08.trusted_list')}
        </Text>
        {petName ? (
          <Text variant="caption" tone="muted">
            {t('tutor_social:AI-08.keep_talking', { pet_name: petName })}
          </Text>
        ) : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 12 },
  stackTight: { gap: 8 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  portrait: { width: 64, height: 64, borderRadius: 32 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  grow: { flex: 1 },
});
