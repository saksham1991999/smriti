/**
 * Photo doubt on the web, AI-16 to AI-19 (`/tutor/photo`). app-core's `PhotoDoubtSession` owns the
 * steps; this screen picks the photo (file picker, the phone camera through `capture`, drag and
 * drop or paste on desktop), prepares it in the browser (lib/photoDoubt) and renders each phase.
 * Gates before AI-16 (`photoDoubtGate`): free students see AI-07, minors without the guardian's
 * `uploads` scope see the AUTH-18 ask, under-13s never reach it (the entries are hidden).
 * AI-17 crops and turns the photo in the browser (Crop.tsx). A photo used offline waits in the
 * device database and is sent when the network is back, here or on the next visit (`queueable`).
 * AI-19 [Ask a follow-up] continues the doubt's own tutor session in AI-02.
 */
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { useNavigate } from "@tanstack/react-router";
import { newIdempotencyKey } from "@smriti/api-client";
import { createFlags } from "@smriti/config";
import { PhotoDoubtSession, photoDoubtGate, type PhotoDoubtState } from "@smriti/app-core";
import { useAppStore } from "@smriti/app-core/react";
import { PlayerProvider, RichText, contentUrl } from "@smriti/lesson-player-web";
import { Banner, Button, ChatBubble, Chip, Icon, Illustration, Spinner, Text, cx, focusRing } from "@smriti/ui-web";
import { useServices } from "../../boot/context";
import { useAgeBand } from "../../components/SignIn";
import { useF2Text } from "../../lib/f2";
import { useMyConsent } from "../../lib/guardian";
import { useI18n } from "../../lib/i18n";
import { stubBundle } from "../../lib/mocks";
import { useOnline } from "../../lib/network";
import { PhotoError, clearQueuedPhoto, photoDoubtPort, prepareWebPhoto, queuePhoto, queuedPhoto } from "../../lib/photoDoubt";
import { useIsPro } from "../../lib/pro";
import { useConfig, useProfileIds } from "../../lib/queries";
import { useTutorUI } from "../../lib/tutor";
import { NotFound, RouteLoading } from "../../shell/States";
import { Page, PageColumns } from "../phase2/shared/Page";
import { ProTeaser } from "../phase2/shared/ProTeaser";
import { SafetyCard } from "../phase2/shared/Safety";
import { useClose } from "../phase2/shared/nav";
import { usePet } from "../phase2/shared/pet";
import { Crop } from "./Crop";
import { useAiText } from "./pending";

/** An unknown age band is treated as a teen's (the stricter gate), never as an adult's. */
export const gateBand = (band: string | null | undefined): string => band ?? "13_17";

export function PhotoDoubtScreen() {
  const s = useServices();
  const config = useConfig();
  const band = gateBand(useAgeBand());
  const pro = useIsPro();
  const close = useClose("/practice");
  const minor = band !== "18p";
  const consent = useMyConsent(minor && pro);
  if (config.isPending) return <RouteLoading />;
  // Under-13s never get photo doubts (R15, no price shown): the entries are hidden, so a stray link is not found.
  // The flags from this answer: the shared copy is applied after the first render.
  const enabled = config.data ? createFlags(config.data.flags).get("feature.photo_doubt") : s.flags.get("feature.photo_doubt");
  if (!enabled || band === "u10" || band === "10_12") return <NotFound />;
  if (minor && pro && consent.isPending && consent.fetchStatus !== "idle") return <RouteLoading />;
  const block = photoDoubtGate({ isPro: pro, ageBand: band, consentScopes: consent.data?.scopes ?? null });
  if (block?.code === "pro_required") return <ProTeaser tool="photo_doubt" onClose={close} />;
  if (block?.code === "guardian_consent_required") return <ConsentNeeded onClose={close} />;
  return <PhotoDoubtFlow onClose={close} />;
}

/** A teen without the guardian's `uploads` scope: AUTH-18 asks for it and comes back here. */
function ConsentNeeded({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  return (
    <Page onBack={onClose} backIcon="X" testID="photo-consent">
      <div className="mx-auto flex w-full max-w-[520px] flex-1 flex-col justify-center gap-4 pb-8">
        <div className="overflow-hidden rounded-card-large bg-primary-tint">
          <Illustration name="scene-guardian-consent" className="aspect-[3/2] w-full" fit="cover" />
        </div>
        <Text variant="title" heading as="h1">
          {t("tutor_social:AI-07.photo_title")}
        </Text>
        <Text>{t("auth:AUTH-18.body", { feature: t("auth:AUTH-18.feature_uploads") })}</Text>
        <Button label={t("auth:AUTH-18.title")} onPress={() => void navigate({ to: "/guardian/ask", search: { scope: "uploads", from: "/tutor/photo" } })} testID="photo-consent-ask" />
        <Button label={t("tutor_social:AI-07.secondary")} variant="ghost" onPress={onClose} />
      </div>
    </Page>
  );
}

const READ_FAIL: Record<string, Parameters<ReturnType<typeof useI18n>["t"]>[0]> = {
  blurry: "tutor_social:AI-18.blurry",
  no_question: "tutor_social:AI-18.no_question",
  multiple: "tutor_social:AI-18.many_questions",
  not_study: "tutor_social:AI-18.not_study",
  personal: "tutor_social:AI-18.not_study",
  unsafe: "tutor_social:AI-18.not_study",
};

function PhotoDoubtFlow({ onClose }: { onClose: () => void }) {
  const s = useServices();
  const { t, locale } = useI18n();
  const ai = useAiText();
  const f2 = useF2Text();
  // `unreadable` and any reason the app doesn't know: ask for a retake; `ai_unavailable`: the reader is down.
  const readFail = (why = "") => {
    const key = READ_FAIL[why];
    return key ? t(key) : f2(why === "ai_unavailable" ? "AI-18.ai_unavailable" : "AI-18.unreadable");
  };
  const navigate = useNavigate();
  const online = useOnline();
  const pet = usePet();
  const exam = useProfileIds()[0] ?? null;
  const userId = useAppStore((x) => x.session.userId) ?? null;
  const [state, setState] = useState<PhotoDoubtState | null>(null);
  /** A queued photo's key, used once for its upload so a resend is still one upload. */
  const nextKey = useRef<string | null>(null);
  const make = () =>
    new PhotoDoubtSession<Blob, AbortSignal>({
      port: photoDoubtPort(s.client, exam),
      newId: () => {
        const k = nextKey.current ?? newIdempotencyKey();
        nextKey.current = null;
        return k;
      },
      online,
      queueable: true,
      exam,
      revealText: t("tutor_social:AI-19.full_solution"),
      abortController: () => new AbortController(),
      onChange: setState,
      onEvent: (e) => s.analytics.track(e.name, e.props),
    });
  const live = useRef<PhotoDoubtSession<Blob, AbortSignal> | null>(null);
  live.current ??= make();
  const session = live.current;
  // Closing AI-19 aborts a running solve stream. A remount (StrictMode) starts a fresh session.
  useEffect(() => {
    if (!live.current) {
      live.current = make();
      setState(live.current.state);
    }
    const mine = live.current;
    return () => {
      mine.dispose();
      live.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const st = state ?? session.state;
  /** The prepared photo AI-17 crops; the upload is the cropped copy. */
  const [raw, setRaw] = useState<Blob | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  /** This doubt waited for the network: AI-18 says so once it is read. */
  const [queued, setQueued] = useState(false);
  const [fileError, setFileError] = useState<"not_image" | "photo_too_large" | null>(null);
  const [editing, setEditing] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const [touch] = useState(() => typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches === true);
  const bundle = useMemo(() => stubBundle(locale, []), [locale]);

  // The network came back: send the waiting photo.
  useEffect(() => {
    session.setOnline(online);
    if (online && session.state.phase === "offline") void session.retry();
  }, [session, online]);
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  // A photo queued on an earlier visit (or before a reload): send it now, or wait for the network.
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    void queuedPhoto(s.storage).then((q) => {
      const sess = live.current;
      if (!q || !sess || sess.state.phase !== "idle") return;
      // Another learner's photo (they signed out before it was sent) is deleted, never sent.
      if (q.userId !== userId) return void clearQueuedPhoto(s.storage);
      setQueued(true);
      nextKey.current = q.key;
      sess.pick();
      sess.picked(q.photo);
      setPreview(URL.createObjectURL(q.photo));
      void sess.use();
    });
    // Once per visit, with the learner of that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Offline: keep the photo in the device database; once the server has read or refused it, forget it.
  useEffect(() => {
    const photo = live.current?.pendingPhoto;
    if (st.phase === "offline" && photo && st.uploadKey) {
      setQueued(true);
      void queuePhoto(s.storage, { photo, key: st.uploadKey, userId, createdAt: new Date().toISOString() });
    }
    if (st.phase === "confirm" || st.phase === "unreadable" || st.phase === "blocked") void clearQueuedPhoto(s.storage);
  }, [s, st.phase, st.uploadKey, userId]);

  const take = async (file: Blob | null | undefined, from: "capture" | "gallery") => {
    if (!file) return;
    setFileError(null);
    s.analytics.track("photo_doubt_step", { step: from });
    try {
      const photo = await prepareWebPhoto(file);
      session.pick();
      setRaw(photo);
      setPreview(null);
      setEditing(false);
      setQueued(false);
      session.picked(photo);
      s.analytics.track("photo_doubt_step", { step: "crop" });
    } catch (err) {
      setFileError(err instanceof PhotoError ? err.code : "not_image");
    }
  };
  const onFile = (from: "capture" | "gallery") => (e: ChangeEvent<HTMLInputElement>) => {
    void take(e.target.files?.[0], from);
    e.target.value = "";
  };
  const retake = () => {
    session.retake();
    session.cancel();
    setRaw(null);
    setPreview(null);
    setEditing(false);
    setQueued(false);
    void clearQueuedPhoto(s.storage);
  };
  // AI-17 [Use photo]: the cropped copy replaces the picked one (a new upload key), then upload or queue.
  const sendCropped = (cropped: Blob) => {
    session.pick();
    session.picked(cropped);
    setRaw(null);
    setPreview(URL.createObjectURL(cropped));
    void session.use();
  };
  const followUp = () => {
    if (!st.sessionId) return;
    const line = st.questionText.trim().split("\n")[0] ?? "";
    useTutorUI.getState().openTutor({ ref: `doubt:${st.photoId ?? ""}`, kind: "doubt", title: line.length > 40 ? `${line.slice(0, 40)}…` : line, sessionId: st.sessionId });
  };

  // Desktop: paste a screenshot anywhere on the capture step.
  const picking = st.phase === "idle" || st.phase === "picking";
  useEffect(() => {
    if (!picking) return;
    const onPaste = (e: ClipboardEvent) => {
      const item = [...(e.clipboardData?.items ?? [])].find((i) => i.type.startsWith("image/"));
      if (item) void take(item.getAsFile(), "gallery");
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picking]);

  const solved = st.phase === "solving" || st.phase === "streaming" || st.phase === "done" || (st.phase === "error" && st.error?.step === "solve") || st.phase === "safety";
  const title = solved ? t("tutor_social:AI-19.title") : picking ? t("tutor_social:AI-07.photo_title") : st.phase === "cropping" ? t("tutor_social:AI-17.title") : t("tutor_social:AI-18.title");
  const petName = pet?.name ?? t("tutor_social:AI-13.pet_fallback");

  const photo = preview && (
    <img src={preview} alt={ai("AI-18.photo_alt")} className="max-h-72 w-full rounded-card bg-surface-sunken object-contain" data-testid="photo-preview" />
  );

  // A gate the server applied after the device's own check: the same screens as before AI-16.
  if (st.phase === "blocked" && st.block?.code === "guardian_consent_required") return <ConsentNeeded onClose={onClose} />;
  if (st.phase === "blocked" && st.block?.code === "pro_required") return <ProTeaser tool="photo_doubt" onClose={onClose} />;

  let body;
  if (picking) {
    body = (
      <div className="flex flex-col gap-4" data-testid="ai-16">
        {!online && <Banner tone="offline" text={t("learn:WEB-02.online_only_title")} />}
        <div
          onDragOver={(e: DragEvent) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e: DragEvent) => {
            e.preventDefault();
            setDragging(false);
            void take(e.dataTransfer.files?.[0], "gallery");
          }}
          className={cx("flex flex-col items-center gap-4 rounded-card-large border-2 border-dashed p-6 text-center transition-colors duration-fast", dragging ? "border-primary bg-primary-tint" : "border-line bg-surface")}
          data-testid="photo-drop"
        >
          <Illustration name="cat-camera" width={160} height={160} />
          <Text variant="heading" as="p" align="center">
            {t("tutor_social:AI-16.hint")}
          </Text>
          <Text tone="muted" align="center">
            {ai("AI-16.drop")}
          </Text>
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
            {touch && <Button label={t("tutor_social:AI-16.shutter_label")} icon="Camera" onPress={() => cameraInput.current?.click()} testID="photo-camera" />}
            <Button label={ai("AI-16.choose_file")} variant={touch ? "secondary" : "primary"} onPress={() => fileInput.current?.click()} testID="photo-choose" />
          </div>
          <input ref={fileInput} type="file" accept="image/*" className="sr-only" tabIndex={-1} aria-hidden onChange={onFile("gallery")} data-testid="photo-file" />
          <input ref={cameraInput} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} aria-hidden onChange={onFile("capture")} />
        </div>
        {fileError && (
          <p role="alert" className="m-0 flex items-start gap-2 text-label text-error-text" data-testid="photo-file-error">
            <Icon name="WarningCircle" size={20} className="mt-0.5" />
            {fileError === "photo_too_large" ? ai("AI-16.too_large") : ai("AI-16.not_image")}
          </p>
        )}
        {/* AI-16 tips as a real list; the bullets hang in the gutter so the text lines up with the card's content (24 px). */}
        <ul className="m-0 flex list-disc flex-col gap-1 ps-6 text-label text-ink-muted marker:text-ink-muted" data-testid="photo-tips">
          <li>{t("tutor_social:AI-16.tips_sheet_lines.1")}</li>
          <li>{t("tutor_social:AI-16.tips_sheet_lines.2")}</li>
          <li>{t("tutor_social:AI-16.tips_sheet_lines.3")}</li>
        </ul>
      </div>
    );
  } else if (st.phase === "cropping" && raw) {
    body = (
      <Crop
        photo={raw}
        onUse={sendCropped}
        onRetake={retake}
        onError={() => {
          retake();
          setFileError("not_image");
        }}
      />
    );
  } else {
    body = (
      <PageColumns
        left={
          <>
            {photo}
            {(st.phase === "confirm" || solved) && (
              <section className="flex flex-col gap-3 rounded-card bg-surface p-4" aria-labelledby="photo-question-head" data-testid="photo-question">
                <Text variant="heading" heading as="h2" id="photo-question-head">
                  {st.phase === "confirm" ? t("tutor_social:AI-18.confirm") : t("tutor_social:AI-18.title")}
                </Text>
                {editing && st.phase === "confirm" ? (
                  <textarea
                    value={st.questionText}
                    onChange={(e) => session.edit(e.target.value)}
                    aria-label={ai("AI-18.question_label")}
                    maxLength={4000}
                    rows={5}
                    className={cx("min-h-28 w-full resize-y rounded-md bg-surface-sunken p-3 text-body text-ink", focusRing)}
                    data-testid="photo-question-edit"
                  />
                ) : (
                  <RichText text={st.questionText} />
                )}
              </section>
            )}
          </>
        }
        right={
          <div className="flex flex-col gap-4">
            {queued && st.phase === "confirm" && <Banner tone="info" icon="CloudCheck" text={t("tutor_social:AI-18.queued_done_banner")} testID="photo-queued-done" />}
            {st.phase === "uploading" && (
              <div className="flex items-center gap-3" role="status" data-testid="photo-reading">
                <Spinner label={t("tutor_social:AI-18.reading")} />
                <Text>{t("tutor_social:AI-18.reading")}</Text>
              </div>
            )}
            {st.phase === "unreadable" && (
              <div className="flex flex-col gap-3" data-testid="photo-unreadable">
                <p role="alert" className="m-0 flex items-start gap-2 rounded-card bg-warning-tint p-4 text-body text-warning-text">
                  <Icon name="Warning" size={20} className="mt-1" />
                  {readFail(st.unreadable?.reason ?? undefined)}
                </p>
                <Button label={t("tutor_social:AI-18.retake")} onPress={retake} testID="photo-retake" />
              </div>
            )}
            {st.phase === "confirm" && (
              <div className="flex flex-col gap-2" data-testid="ai-18">
                <Button label={t("tutor_social:AI-18.solve")} disabled={!online || !st.questionText.trim()} onPress={() => void session.solve()} testID="photo-solve" />
                <Button label={t("tutor_social:AI-18.edit")} variant="secondary" onPress={() => setEditing((v) => !v)} testID="photo-edit" />
                <Button label={t("tutor_social:AI-18.retake")} variant="ghost" onPress={retake} />
              </div>
            )}
            {st.phase === "offline" && (
              // AI-18 queued: the photo waits on this device and goes as soon as the network is back.
              <div role="status" className="flex flex-col gap-3" data-testid="photo-queued">
                <p className="m-0 flex items-center gap-2 text-label font-bold text-ink">
                  <Icon name="CloudArrowUp" size={20} />
                  {t("tutor_social:AI-18.queued_row")}
                </p>
                <Text tone="muted">{t("tutor_social:AI-18.queued_offline")}</Text>
                <Button label={t("tutor_social:AI-18.retake")} variant="ghost" onPress={retake} testID="photo-retake" />
              </div>
            )}
            {st.phase === "error" && (
              <div role="alert" className="flex flex-col gap-3 rounded-card bg-surface-sunken p-4" data-testid="photo-error">
                <Text>{t("tutor_social:AI-02.server_error")}</Text>
                <Button label={t("tutor_social:AI-02.try_again")} variant="secondary" disabled={!online} onPress={() => void session.retry()} testID="photo-retry" />
                <Button label={t("tutor_social:AI-18.retake")} variant="ghost" onPress={retake} />
              </div>
            )}
            {st.phase === "blocked" && (
              // Copy by the block's code; none of these offers [Try again] (the answer would not change).
              <div role="status" className={cx("flex flex-col gap-2 rounded-card p-4", st.block?.code === "quota_exhausted" ? "bg-streak-tint" : "bg-surface-sunken")} data-testid="photo-blocked" data-code={st.block?.code}>
                {st.block?.code === "quota_exhausted" ? (
                  <>
                    <Text variant="heading">{t("tutor_social:AI-06.pro_fair_use_variant_title")}</Text>
                    <Text>{t("tutor_social:AI-06.pro_fair_use_variant_body")}</Text>
                  </>
                ) : st.block?.code === "time_limit_reached" ? (
                  <>
                    <Text variant="heading">{t("me_money:SET-19.body_limit")}</Text>
                    <Text>{t("me_money:SET-19.saved")}</Text>
                  </>
                ) : (
                  <Text>{st.block?.code === "parent_turned_off" ? ai("AI-16.parent_off") : ai("AI-16.unavailable")}</Text>
                )}
              </div>
            )}
            {st.phase === "safety" && st.safety && <SafetyCard info={{ kind: st.safety.kind === "crisis" ? "crisis" : "refusal", helplines: st.safety.helplines }} topicTitle="" onBack={retake} />}
            {(st.phase === "solving" || st.phase === "streaming" || st.phase === "done" || (st.phase === "error" && st.answer)) && (
              <ChatBubble role="tutor" authorName={petName} avatar={pet ? { species: pet.species } : undefined} streaming={st.phase === "solving" || st.phase === "streaming"} testID="photo-answer">
                {st.answer ? <RichText text={st.answer} /> : undefined}
              </ChatBubble>
            )}
            {st.phase === "done" && (
              <div className="flex flex-col gap-3" data-testid="ai-19">
                {!st.revealed && <Button label={t("tutor_social:AI-19.full_solution")} disabled={!online} onPress={() => void session.solve(true)} testID="photo-reveal" />}
                {st.similar.status === "ready" && st.similar.concepts.length > 0 && (
                  <div className="flex flex-col gap-2" data-testid="photo-concepts">
                    <Text variant="label">{t("tutor_social:AI-19.concepts")}</Text>
                    <div className="flex flex-wrap gap-2">
                      {st.similar.concepts.map((c) => (
                        <Chip
                          key={c.id}
                          kind="filter"
                          tone="subject"
                          label={c.name[locale] ?? c.name.en ?? c.id}
                          onPress={() => void navigate({ to: "/learn/topic/$topicId", params: { topicId: c.topicId } })}
                          testID={`photo-concept-${c.id}`}
                        />
                      ))}
                    </div>
                  </div>
                )}
                {st.similar.status === "ready" && st.similar.questionIds.length > 0 && st.similar.concepts[0] && (
                  <Button
                    label={ai("AI-19.similar_n", { n: st.similar.questionIds.length })}
                    variant={st.revealed ? "primary" : "ghost"}
                    disabled={!online}
                    onPress={() => {
                      s.analytics.track("photo_doubt_similar_opened", { count: st.similar.questionIds.length });
                      // PRC-03 with exactly these questions (a fixed set), as on mobile.
                      void navigate({ to: "/practice/drill/$topicId", params: { topicId: st.similar.concepts[0]!.topicId }, search: { questions: st.similar.questionIds.join(",") } });
                    }}
                    testID="photo-similar"
                  />
                )}
                {st.sessionId && <Button label={t("tutor_social:AI-19.follow_up")} variant="ghost" icon="ChatCircleText" onPress={followUp} testID="photo-follow-up" />}
                <Button label={t("tutor_social:AI-18.retake")} variant="ghost" onPress={retake} testID="photo-new" />
              </div>
            )}
          </div>
        }
      />
    );
  }

  return (
    <Page title={title} onBack={onClose} backIcon="X" width="lg" testID="photo-doubt">
      {/* RichText (KaTeX in the question and the answer) reads the player context. */}
      <PlayerProvider value={{ t, bundle, contentBaseUrl: contentUrl(s.contentBaseUrl, ""), online }}>{body}</PlayerProvider>
    </Page>
  );
}
