/**
 * AI-21 role play, hosted in place on the LES-01.16 card. lesson-core's `RolePlaySession` owns the
 * rules (phases, goals, caps, retries); this view renders its state and sends the student's taps.
 * The lesson player hides its own footer while this shows, so [Continue lesson], [Wrap up] and
 * [Skip] live here and call the slot's `onComplete` or `onSkip`.
 */
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { newIdempotencyKey, unwrap } from "@smriti/api-client";
import { RolePlaySession, rolePlayControls, type RolePlaySlotProps, type RolePlayState } from "@smriti/lesson-core";
import { RichText } from "@smriti/lesson-player-web";
import { Button, ChatBubble, ChatInput, Chip, Icon, IconButton, PetLine, Spinner, Text, cx, focusRing, useUI } from "@smriti/ui-web";
import { useServices } from "../../boot/context";
import { useI18n } from "../../lib/i18n";
import { useW3 } from "../../lib/parent";
import { useIsPro } from "../../lib/pro";
import { rolePlayPort } from "../../lib/rolePlay";
import { prefs } from "../../platform/web";
import { useAiText } from "../ai/pending";
import { SafetyCard } from "../phase2/shared/Safety";
import { errorCode } from "../phase2/shared/errors";
import { MicDialog, micSupported, queryMic, useMicGate } from "../phase2/shared/mic";
import { usePet } from "../phase2/shared/pet";
import { clock, useRecorder } from "../phase2/shared/recorder";

/** ponytail: no role-play recording cap in config; a spoken reply is short, so one minute bounds it. */
const MAX_REPLY_SECONDS = 60;
const DEMO_SEEN = "roleplay_demo_seen";

/**
 * AI-21 mic: record one reply (MediaRecorder), send it to `/v1/speech/dictation`, and send the
 * words as the student's turn. Shown only while `feature.voice_tutor` is on (the mic ships with
 * voice, AI-12), for students who may type (never under-13s), and when the browser can record and
 * the mic is not blocked. Free students see it with a lock and go to AI-07 / PAY-01 (Pro).
 */
function useRolePlayMic({ enabled, locale, onText }: { enabled: boolean; locale: "en" | "hi"; onText: (text: string) => void }) {
  const s = useServices();
  const { t } = useI18n();
  const w3 = useW3();
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const gate = useMicGate((result) => s.analytics.track("voice_permission_result", { result }));
  const transcribe = async (blob: Blob | null) => {
    if (!blob) return;
    setBusy(true);
    setNote(null);
    try {
      const out = await unwrap(
        s.client.POST("/v1/speech/dictation", {
          params: { query: { locale } },
          body: blob as unknown as string,
          bodySerializer: (b: unknown) => b as Blob,
          headers: { "Content-Type": blob.type || "audio/webm" },
        }),
        s.client,
      );
      const text = out.text.trim();
      if (text) onText(text);
      else setNote(w3("AI-21.heard_nothing"));
    } catch (e) {
      const code = errorCode(e);
      if (code === "guardian_consent_required" || code === "voice_not_for_age") setAvailable(false);
      setNote(code === "guardian_consent_required" ? t("tutor_social:AI-10.voice_scope_note") : t("tutor_social:AI-10.transcribe_failed"));
    } finally {
      setBusy(false);
    }
  };
  const rec = useRecorder(MAX_REPLY_SECONDS, (b) => void transcribe(b));

  useEffect(() => {
    let live = true;
    if (!enabled || typeof MediaRecorder === "undefined" || !micSupported()) setAvailable(false);
    else void queryMic().then((p) => live && setAvailable(p === "granted" || p === "unknown"));
    return () => {
      live = false;
    };
  }, [enabled]);

  const toggle = async () => {
    if (busy) return;
    if (rec.state === "recording") return void transcribe(await rec.stop());
    setNote(null);
    const stream = await gate.request();
    if (!stream) {
      // Blocked: hide the mic and keep the reply chips and the text box (AI-12 fallback). "Not now" keeps it.
      if ((await queryMic()) === "denied") setAvailable(false);
      return;
    }
    if (!rec.start(stream)) {
      stream.getTracks().forEach((tr) => tr.stop());
      setAvailable(false);
    }
  };
  return { available: enabled && available, recording: rec.state === "recording", seconds: rec.seconds, busy, note, toggle, gate };
}

export interface RolePlayViewProps extends RolePlaySlotProps {
  /** The character portrait (bundle media), or null when it is not ready. */
  portrait: { url: string; alt: string } | null;
  /** Under-13s and little learners: reply chips only. */
  repliesOnly: boolean;
  /** Marks the card "to revisit" before the lesson moves on (skipped offline, or at a cap). */
  onRevisit: () => Promise<void>;
}

export function RolePlayView(props: RolePlayViewProps) {
  const { card, locale, online, onComplete, onSkip, onRevisit } = props;
  const s = useServices();
  const { t } = useI18n();
  const ai = useAiText();
  const pet = usePet();
  const [state, setState] = useState<RolePlayState | null>(null);
  const [session] = useState(
    () =>
      new RolePlaySession({
        card,
        locale,
        online,
        repliesOnly: props.repliesOnly,
        port: rolePlayPort(s.client),
        newId: newIdempotencyKey,
        onChange: setState,
        onEvent: (e) => s.analytics.track(e.name, e.props),
      }),
  );
  const [draft, setDraft] = useState("");
  const [info, setInfo] = useState(false);
  const left = useRef(false);
  const st = state ?? session.state;
  const c = rolePlayControls(st);
  const name = card.character.name;
  const w3 = useW3();
  const navigate = useNavigate();
  const isPro = useIsPro();
  const mic = useRolePlayMic({ enabled: s.flags.get("feature.voice_tutor") && !props.repliesOnly, locale, onText: (text) => void session.send({ text, via: "voice" }) });
  // AI-21 first time: a short demo with [Got it]; the "?" in the header shows it again.
  const [demo, setDemo] = useState(() => prefs.get(DEMO_SEEN) === null);
  const [demoRun, setDemoRun] = useState(0);
  const closeDemo = () => {
    prefs.set(DEMO_SEEN, "1");
    setDemo(false);
  };

  useEffect(() => {
    void session.dispatch({ type: "online", online });
  }, [session, online]);

  // The student left the card: a finished or capped chat goes on; a skip may be marked to revisit first.
  useEffect(() => {
    if (left.current || !st.result) return;
    left.current = true;
    if (st.result === "completed") onComplete();
    else void (st.revisit ? onRevisit().catch(() => undefined) : Promise.resolve()).then(onSkip);
  }, [st.result, st.revisit, onComplete, onSkip, onRevisit]);

  const busy = st.phase === "sending" || st.phase === "wrapping";
  const readOnly = st.phase === "offline" || st.phase === "blocked";
  const met = st.goals.filter((g) => g.met).length;
  const blockLine =
    st.block?.code === "roleplay_daily_cap"
      ? st.block.under13
        ? t("tutor_social:AI-21.daily_cap_under_13")
        : t("tutor_social:AI-21.daily_cap_free_13")
      : st.block?.code === "quota_exhausted"
        ? t("tutor_social:AI-06.pro_fair_use_variant_title")
        : ai("AI-21.unavailable");
  const send = () => {
    const text = draft.trim();
    if (!text) return;
    setDraft("");
    void session.send({ text });
  };

  return (
    <div className="flex flex-col gap-4" data-testid="ai-21" data-phase={st.phase}>
      <div className="flex items-start gap-3">
        <Portrait src={props.portrait?.url ?? null} alt={props.portrait?.alt ?? ""} size={64} />
        <div className="flex min-w-0 flex-1 flex-col">
          <Text variant="heading" heading as="h2">
            {name}
          </Text>
          <Text variant="caption" tone="muted">
            {card.character.era}
          </Text>
          <Text variant="caption" tone="muted" testID="roleplay-ai-label">
            {t("tutor_social:AI-21.ai_label")}
          </Text>
        </div>
        <IconButton icon="Info" label={t("tutor_social:AI-21.ai_label")} onPress={() => setInfo((v) => !v)} testID="roleplay-info" />
        <IconButton
          icon="Question"
          label={t("tutor_social:AI-21.demo_title")}
          onPress={() => {
            setDemo(true);
            setDemoRun((n) => n + 1);
          }}
          testID="roleplay-demo-replay"
        />
      </div>
      {info && (
        <Text variant="caption" testID="roleplay-info-text">
          {t("tutor_social:AI-21.info_sheet")}
        </Text>
      )}
      {demo && <RolePlayDemo key={demoRun} name={name} reply={st.replies[0]?.text ?? null} goal={st.goals[0]?.text ?? null} mic={mic.available} onDone={closeDemo} />}

      {st.goals.length > 0 && (
        <section className="flex flex-col gap-2 rounded-md bg-subject-tint p-4" aria-label={t("tutor_social:AI-21.goals_header")} data-testid="roleplay-goals">
          <div className="flex items-baseline justify-between gap-2">
            <Text variant="label">{t("tutor_social:AI-21.goals_header")}</Text>
            <Text variant="caption" tone="muted" numeric testID="roleplay-goals-count">
              {ai("AI-21.goals_progress", { met, total: st.goals.length })}
            </Text>
          </div>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {st.goals.map((g, i) => (
              <li key={i} className="flex items-start gap-2" data-met={g.met || undefined}>
                <Icon name={g.met ? "CheckCircle" : "Circle"} weight={g.met ? "fill" : "bold"} color={g.met ? "success" : "inkMuted"} size={20} className="mt-0.5 shrink-0" />
                <span role="checkbox" aria-checked={g.met} aria-readonly className="min-w-0 flex-1 text-body text-ink">
                  {g.text}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div role="log" aria-live="polite" className="flex flex-col gap-3" data-testid="roleplay-chat">
        {st.messages.map((m) =>
          m.role === "character" ? (
            <CharacterLine key={m.id} name={name} portrait={props.portrait?.url ?? null} says={ai("AI-21.says", { name })}>
              <RichText text={m.text} />
            </CharacterLine>
          ) : (
            <ChatBubble key={m.id} role="student" text={m.text} testID="roleplay-student" />
          ),
        )}
        {st.pending && <ChatBubble role="student" text={st.pending.text} testID="roleplay-student" />}
        {st.phase === "sending" && (
          <CharacterLine name={name} portrait={props.portrait?.url ?? null} says="">
            <Text tone="muted">{ai("AI-21.typing", { name })}</Text>
          </CharacterLine>
        )}
      </div>

      {st.phase === "step_out" && (
        <div className="flex flex-col gap-2" data-testid="roleplay-step-out">
          {pet ? <PetLine pet={{ species: pet.species, mood: "thinking" }} petName={pet.name} text={t("tutor_social:AI-21.step_out_pet_line")} /> : <Text>{t("tutor_social:AI-21.step_out_pet_line")}</Text>}
        </div>
      )}
      {st.phase === "crisis" && <SafetyCard info={{ kind: "crisis", helplines: st.helplines }} topicTitle="" onBack={() => void session.dispatch({ type: "back_to_story" })} />}
      {c.backToStory && st.phase === "step_out" && (
        <Button label={t("tutor_social:AI-21.step_back_in")} variant="secondary" onPress={() => void session.dispatch({ type: "back_to_story" })} testID="roleplay-back" />
      )}

      {st.phase === "error" && (
        <div role="alert" className="flex flex-col gap-2 rounded-md bg-surface-sunken p-3" data-testid="roleplay-error">
          <Text>{ai("AI-21.error")}</Text>
          {c.retry && <Button label={t("tutor_social:AI-02.try_again")} variant="secondary" size="sm" onPress={() => void session.dispatch({ type: "retry" })} testID="roleplay-retry" />}
        </div>
      )}
      {st.inputError && (
        <Text variant="caption" tone="error" testID="roleplay-input-error">
          {t("tutor_social:AI-02.server_error")}
        </Text>
      )}

      {(st.phase === "ended" || (st.phase === "done" && st.summary)) && (
        <section className="flex flex-col gap-3 rounded-md bg-surface-sunken p-4" aria-labelledby="roleplay-summary" data-testid="roleplay-summary">
          <Text variant="heading" heading as="h3" id="roleplay-summary">
            {st.endReason === "turn_cap" ? t("tutor_social:AI-21.turn_cap", { character_name: name }) : t("tutor_social:AI-21.summary_title")}
          </Text>
          {st.summary && st.summary.foundOut.length > 0 && (
            <ul className="m-0 flex flex-col gap-1 ps-5">
              {st.summary.foundOut.map((f, i) => (
                <li key={i}>
                  <Text>{f}</Text>
                </li>
              ))}
            </ul>
          )}
          {st.summary && st.summary.concepts.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {st.summary.concepts.map((x) => (
                <Chip key={x.id} label={x.name} kind="status" tone="subject" />
              ))}
            </div>
          )}
        </section>
      )}

      {(st.phase === "offline" || st.phase === "blocked") && (
        <p className="m-0 flex items-start gap-2 rounded-md bg-surface-sunken p-3 text-label text-ink" role="status" data-testid={st.phase === "offline" ? "roleplay-offline" : "roleplay-blocked"}>
          <Icon name={st.phase === "offline" ? "WifiSlash" : "Info"} size={20} className="mt-0.5 shrink-0" />
          {st.phase === "offline" ? t("tutor_social:AI-21.offline") : blockLine}
        </p>
      )}

      {(c.replies || readOnly) && st.replies.length > 0 && (
        <div className="flex flex-wrap gap-2" data-testid="roleplay-replies">
          {st.replies.map((r) => (
            <button
              key={r.index}
              type="button"
              disabled={!c.replies || busy}
              onClick={() => void session.send({ replyIndex: r.index })}
              className={cx(
                // Devanagari sits high in the line box: the Hindi padding moves the text 2 px down to the centre.
                "min-h-12 max-w-full rounded-[24px] bg-surface-raised px-4 py-2 text-start [&:lang(hi)]:pt-2.5 [&:lang(hi)]:pb-1.5 text-label text-ink ring-1 ring-line ring-inset transition-colors duration-fast enabled:hover:bg-primary-tint disabled:text-ink-muted",
                focusRing,
              )}
              data-testid={`roleplay-reply-${r.index}`}
            >
              {r.text}
            </button>
          ))}
        </div>
      )}

      {c.text && (
        <ChatInput
          value={draft}
          onChange={setDraft}
          onSend={send}
          label={t("tutor_social:AI-21.input_placeholder")}
          placeholder={t("tutor_social:AI-21.input_placeholder")}
          maxLength={s.flags.get("tutor.max_input_chars") ?? 1000}
          disabled={busy || mic.recording || mic.busy}
          className="rounded-md border-t-0! px-0!"
          trailing={
            mic.available ? (
              <button
                type="button"
                aria-label={mic.recording ? w3("AI-21.mic_stop") : isPro ? w3("AI-21.mic") : w3("AI-21.mic_pro")}
                aria-pressed={mic.recording}
                disabled={busy || mic.busy || !online}
                onClick={() => (isPro ? void mic.toggle() : void navigate({ to: "/pro", search: { source: "tutor_voice" } }))}
                className={cx(
                  "relative grid size-12 shrink-0 place-items-center rounded-full transition-colors duration-fast enabled:hover:bg-surface-sunken disabled:text-ink-disabled",
                  mic.recording ? "text-error-text" : "text-ink",
                  focusRing,
                )}
                data-testid="roleplay-mic"
              >
                <Icon name={mic.recording ? "Stop" : "Microphone"} weight={mic.recording ? "fill" : "bold"} />
                {/* In the corner, clear of the mic's stand. */}
                {!isPro && <Icon name="LockSimple" size={16} className="absolute -right-0.5 -bottom-0.5" />}
              </button>
            ) : undefined
          }
          testID="roleplay-input"
        />
      )}
      {(mic.recording || mic.busy || mic.note) && (
        <p role="status" className="m-0 flex items-center gap-2 text-caption text-ink-muted" data-testid="roleplay-mic-status">
          {mic.busy && <Spinner />}
          {mic.recording ? w3("AI-21.listening", { time: clock(mic.seconds) }) : mic.busy ? t("tutor_social:AI-10.transcribing") : mic.note}
        </p>
      )}
      <MicDialog state={mic.gate.dialog} onAllow={() => void mic.gate.allow()} onDismiss={mic.gate.dismiss} />

      <div className="flex flex-col gap-2">
        {c.continue && <Button label={t("tutor_social:AI-21.continue")} onPress={() => void session.dispatch({ type: "continue" })} testID="roleplay-continue" />}
        {c.wrapUp && <Button label={t("tutor_social:AI-21.wrap_up")} variant="ghost" onPress={() => void session.dispatch({ type: "wrap_up" })} testID="roleplay-wrap-up" />}
        {c.skip && !(st.phase === "blocked" && c.continue) && (
          <Button
            label={readOnly ? t("tutor_social:AI-21.skip_for_now") : t("tutor_social:AI-21.skip")}
            variant={readOnly ? "primary" : "ghost"}
            onPress={() => void session.dispatch({ type: "skip" })}
            testID="roleplay-skip"
          />
        )}
      </div>
    </div>
  );
}

/**
 * AI-21 first time (about 10 seconds): the card's own first reply is tapped, then its first goal
 * gets a tick. Every line is on screen from the start; only the two states change. With reduced
 * motion it shows the end state at once.
 */
function RolePlayDemo({ name, reply, goal, mic, onDone }: { name: string; reply: string | null; goal: string | null; mic: boolean; onDone: () => void }) {
  const { t } = useI18n();
  const w3 = useW3();
  const { reducedMotion } = useUI();
  const [step, setStep] = useState(reducedMotion ? 2 : 0);
  useEffect(() => {
    if (reducedMotion) return;
    const tap = setTimeout(() => setStep(1), 2500);
    const tick = setTimeout(() => setStep(2), 6000);
    return () => {
      clearTimeout(tap);
      clearTimeout(tick);
    };
  }, [reducedMotion]);
  return (
    <section aria-labelledby="roleplay-demo-title" className="flex flex-col gap-3 rounded-md bg-surface-sunken p-4" data-testid="roleplay-demo" data-step={step}>
      <h3 id="roleplay-demo-title" className="m-0 text-heading">
        {t("tutor_social:AI-21.demo_title")}
      </h3>
      <p className="m-0 text-body text-ink">{w3("AI-21.demo_reply", { name })}</p>
      {reply && (
        <span aria-hidden className={cx("max-w-full self-start rounded-[24px] px-4 py-2 text-label text-ink ring-1 ring-inset transition-colors duration-base", step >= 1 ? "bg-primary-tint ring-primary" : "bg-surface-raised ring-line")}>
          {reply}
        </span>
      )}
      {mic && <p className="m-0 text-body text-ink">{w3("AI-21.demo_mic")}</p>}
      <p className="m-0 text-body text-ink">{w3("AI-21.demo_goal")}</p>
      {goal && (
        <span aria-hidden className="flex items-start gap-2">
          <Icon name={step >= 2 ? "CheckCircle" : "Circle"} weight={step >= 2 ? "fill" : "bold"} color={step >= 2 ? "success" : "inkMuted"} size={20} className={cx("mt-0.5 shrink-0", step >= 2 && "motion-safe:animate-[sm-pop_0.3s_ease-out_1]")} />
          <span className="min-w-0 flex-1 text-body text-ink">{goal}</span>
        </span>
      )}
      <Button label={w3("AI-21.demo_done")} variant="secondary" size="sm" onPress={onDone} className="self-start" testID="roleplay-demo-done" />
    </section>
  );
}

/** A character's message: portrait 24, the bubble on the left. The name is read before the text. */
function CharacterLine({ name, portrait, says, children }: { name: string; portrait: string | null; says: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2" data-testid="roleplay-character">
      <Portrait src={portrait} alt="" size={24} />
      {/* surfaceRaised in Night Colour, set for both the system and the chosen dark theme (`dark:` alone only sees the chosen one). */}
      <div className="min-w-0 max-w-[85%] rounded-[20px] rounded-tl-[6px] bg-surface-sunken px-4 py-2.5 text-body text-ink dark:bg-surface-raised [@media(prefers-color-scheme:dark)]:[:root:not([data-theme=light])_&]:bg-surface-raised">
        {says && <span className="sr-only">{says}: </span>}
        <span className="sr-only">{says ? "" : name}</span>
        {children}
      </div>
    </div>
  );
}

/** The character portrait from the bundle, round; the bare UserCircle mark when it is missing or fails (offline). */
function Portrait({ src, alt, size }: { src: string | null; alt: string; size: 24 | 64 }) {
  const [failed, setFailed] = useState(false);
  const box = size === 64 ? "size-16" : "mt-1 size-6";
  // The icon scales with the slot (CSS size wins over the SVG's own width and height).
  if (!src || failed) return <Icon name="UserCircle" color="subjectText" className={box} />;
  return <img src={src} alt={alt} aria-hidden={alt ? undefined : true} width={size} height={size} onError={() => setFailed(true)} className={`shrink-0 rounded-full bg-subject-tint object-cover ${box}`} />;
}
