/**
 * Challenge duels (B10): SOC-15 setup and SOC-16 random matching (`/friends/duel`), then one duel
 * room (`/duel/{id}`) that moves through SOC-16 waiting, SOC-17 countdown, SOC-18 live and SOC-19
 * result. The server keeps the clock, holds the keys and scores; the room follows the duel channel
 * by SSE (`/v1/duels/{id}/stream`) and re-reads the duel on every event, with a 1 s safety poll.
 * Answers carry an Idempotency-Key. No bots: "Practise solo" is labelled and unranked.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { newIdempotencyKey, readSse, unwrap, type Schemas } from "@smriti/api-client";
import type { Answer } from "@smriti/lesson-core";
import { PlayerProvider, QuestionView, contentUrl } from "@smriti/lesson-player-web";
import { useAppStore } from "@smriti/app-core/react";
import { Banner, Button, ChoiceChips, Dialog, DuelScoreBar, EmptyState, FriendRow, Icon, IconButton, PetAvatar, Sheet, Text, Timer, cx, PageMain } from "@smriti/ui-web";
import { useServices } from "../../boot/context";
import { useCatalog } from "../../lib/content";
import { useI18n } from "../../lib/i18n";
import { localizeQuestion, stubBundle } from "../../lib/mocks";
import { useOnline } from "../../lib/network";
import { useProfileIds } from "../../lib/queries";
import { errorLine, has, personName, sk, speciesOf, useSocialGate, useSocialQuery, usePending } from "../../lib/social";
import { toast } from "../../lib/toast";
import { RouteLoading } from "../../shell/States";
import { errorCode } from "../phase2/shared/errors";
import { Page } from "../phase2/shared/Page";
import { Gated, OfflineBanner, PersonSheet, ReportSheet, SocialPage, type PersonTarget } from "./parts";

type Duel = Schemas["DuelState"];
const ENDED: Duel["status"][] = ["finished", "expired", "declined", "abandoned"];

// ── SOC-15 · Duel setup (and SOC-16 random matching) ──────────────────────

export function DuelSetup() {
  const { t } = useI18n();
  return (
    <SocialPage title={t("tutor_social:SOC-15.title")} testID="soc-15" entry="duel" width="lg">
      <SetupBody />
    </SocialPage>
  );
}

function SetupBody() {
  const s = useServices();
  const { t } = useI18n();
  const p = usePending();
  const navigate = useNavigate();
  const online = useOnline();
  const { friend: pre } = useSearch({ from: "/friends/duel" });
  const { gate } = useSocialGate();
  const exam = useProfileIds()[0] ?? null;
  const { subjects } = useCatalog();
  const friends = useSocialQuery(sk.friends, (c) => unwrap(c.GET("/v1/friends"), c));
  const canFriend = has(gate, "friend_duel");
  const canRandom = has(gate, "random_duel");
  const list = (friends.data ?? []).filter((f) => f.person.user_id);
  const [mode, setMode] = useState<"friend" | "random" | null>(null);
  const [pick, setPick] = useState<string | null>(pre ?? null);
  const [subject, setSubject] = useState<string | null>(null);
  const [matching, setMatching] = useState(false);
  const [demo, setDemo] = useState(false);
  const who = mode ?? (canFriend && (list.length > 0 || pre) ? "friend" : canRandom ? "random" : "friend");
  const sub = subject ?? subjects[0]?.id ?? null;
  const family = subjects.find((x) => x.id === sub)?.family ?? "none";
  const start = useMutation({
    mutationFn: (solo: boolean) => unwrap(s.client.POST("/v1/duels", { body: solo ? { solo: true, exam_profile_id: exam, subject_id: sub } : { solo: false, opponent_id: pick, exam_profile_id: exam, subject_id: sub } }), s.client),
    onSuccess: (d) => {
      s.analytics.track("duel_setup", { relation: d.relation, subject_family: family });
      void navigate({ to: "/duel/$duelId", params: { duelId: d.id } });
    },
    onError: (e) => toast.show(errorLine(errorCode(e), t, p), { tone: "error" }),
  });
  const random = useMutation({
    mutationFn: () => unwrap(s.client.POST("/v1/duels/random", { body: { exam_profile_id: exam, subject_id: sub } }), s.client),
    onSuccess: (q) => {
      s.analytics.track("duel_setup", { relation: "random", subject_family: family });
      if (q.paused_until) toast.show(p("SOC-15.random_paused", { m: Math.max(1, Math.ceil((Date.parse(q.paused_until) - Date.now()) / 60_000)) }), { tone: "error" });
      else setMatching(true);
    },
    onError: (e) => toast.show(errorLine(errorCode(e), t, p), { tone: "error" }),
  });
  if (matching) return <Matching onSolo={() => start.mutate(true)} onFriend={() => { setMatching(false); setMode("friend"); }} onCancel={() => setMatching(false)} />;
  const qCount = s.flags.get("duel.question_count");
  const qSeconds = s.flags.get("duel.question_seconds");
  const ready = online && (who === "random" ? canRandom : !!pick);
  const card = (value: "friend" | "random", icon: "UsersThree" | "Shuffle", label: string, disabled: boolean) => (
    <button
      type="button"
      role="radio"
      aria-checked={who === value}
      disabled={disabled}
      onClick={() => setMode(value)}
      data-testid={`soc-15-${value}`}
      className={cx("relative flex min-h-24 flex-1 flex-col items-center justify-center gap-2 rounded-card bg-surface p-4 text-label font-bold text-ink ring-inset focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-primary", who === value ? "ring-2 ring-primary" : "ring-1 ring-line", disabled && "opacity-60")}
    >
      <Icon name={icon} size={32} className={who === value ? "text-primary-text" : "text-ink-muted"} />
      {label}
      {who === value && <Icon name="CheckCircle" weight="fill" size={20} className="absolute top-2 right-2 text-primary-text" />}
    </button>
  );
  return (
    <div className="grid gap-6 min-[600px]:grid-cols-2">
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="m-0 text-heading">{t("tutor_social:SOC-15.who")}</h2>
          <IconButton icon="Question" label={t("tutor_social:SOC-15.demo_title")} onPress={() => setDemo(true)} testID="soc-15-help" />
        </div>
        <div role="radiogroup" aria-label={t("tutor_social:SOC-15.who")} className="flex gap-3">
          {card("friend", "UsersThree", t("tutor_social:SOC-15.a_friend"), !canFriend)}
          {card("random", "Shuffle", t("tutor_social:SOC-15.random"), !canRandom)}
        </div>
        {!canRandom && canFriend && <Text variant="caption" tone="muted">{t("tutor_social:SOC-15.under_13_random")}</Text>}
        {who === "random" && <p className="m-0 flex items-center gap-2 text-caption text-ink-muted"><Icon name="ShieldCheck" size={16} />{t("tutor_social:SOC-15.random_note")}</p>}
      </div>
      <div className="flex flex-col gap-4">
        {who === "friend" &&
          (friends.isPending ? (
            <RouteLoading />
          ) : list.length === 0 ? (
            <Button label={t("tutor_social:SOC-01.empty_cta")} variant="secondary" icon="UserPlus" onPress={() => void navigate({ to: "/friends/add" })} testID="soc-15-add-friends" />
          ) : (
            <div role="radiogroup" aria-label={t("tutor_social:SOC-15.a_friend")} className="flex flex-col gap-1" data-testid="soc-15-friends">
              {list.map((f) => (
                <FriendRow key={f.person.user_id} name={personName(f.person, t)} avatar={{ species: speciesOf(f.person) }} selectable selected={pick === f.person.user_id} onPress={() => setPick(f.person.user_id ?? null)} testID={`soc-15-friend-${f.person.user_id}`} />
              ))}
            </div>
          ))}
        {subjects.length > 0 && (
          <ChoiceChips label={t("tutor_social:SOC-15.pick_a_subject")} options={subjects.map((x) => ({ value: x.id, label: x.name }))} value={sub ? [sub] : []} onChange={([v]) => setSubject(v ?? null)} testID="soc-15-subject" />
        )}
        <Text variant="caption" tone="muted" numeric>
          {t("tutor_social:SOC-15.rules", { count: qCount, s: qSeconds })}
        </Text>
        <Button label={online ? t("tutor_social:SOC-15.start") : t("tutor_social:SOC-15.offline")} icon="Lightning" disabled={!ready} loading={start.isPending || random.isPending} onPress={() => (who === "random" ? random.mutate() : start.mutate(false))} testID="soc-15-start" />
      </div>
      <Sheet open={demo} onOpenChange={setDemo} title={t("tutor_social:SOC-15.demo_title")} height="40" testID="soc-15-demo">
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {(["demo_lines.1", "demo_lines.2", "demo_lines.3"] as const).map((k, i) => (
            <li key={k} className="flex items-center gap-3 text-body text-ink">
              <Icon name={i === 0 ? "Cards" : i === 1 ? "Lightning" : "SignOut"} className="shrink-0 text-ink-muted" />
              {t(`tutor_social:SOC-15.${k}`)}
            </li>
          ))}
        </ul>
      </Sheet>
    </div>
  );
}

/** SOC-16 random matching: real students only; after the timeout, three ways forward. */
function Matching({ onSolo, onFriend, onCancel }: { onSolo: () => void; onFriend: () => void; onCancel: () => void }) {
  const s = useServices();
  const pet = useAppStore((x) => x.pet);
  const { t } = useI18n();
  const navigate = useNavigate();
  const started = useRef(Date.now());
  const [base, setBase] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  const timeout = s.flags.get("duel.match_timeout_seconds") * 1000;
  const q = useQuery({ queryKey: sk.queue, queryFn: () => unwrap(s.client.GET("/v1/duels/random"), s.client), refetchInterval: 1000, gcTime: 0 });
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, []);
  // Leaving this screen any way (back, a tab, closing) takes the learner out of the server's queue,
  // unless a match was found or they already left by a button.
  const out = useRef(false);
  useEffect(
    () => () => {
      if (!out.current) void s.client.DELETE("/v1/duels/random");
    },
    [s],
  );
  useEffect(() => {
    const d = q.data?.duel;
    if (q.data?.state === "matched" && d) {
      out.current = true;
      s.analytics.track("duel_match_wait", { result: "found", wait_ms: Date.now() - started.current });
      void navigate({ to: "/duel/$duelId", params: { duelId: d.id } });
    }
  }, [q.data, navigate, s]);
  const leave = (result: "cancelled" | "solo" | "timeout") => {
    out.current = true;
    s.analytics.track("duel_match_wait", { result, wait_ms: Date.now() - started.current });
    void s.client.DELETE("/v1/duels/random");
  };
  const timedOut = q.data?.timed_out || now - base >= timeout;
  const secs = Math.floor((now - started.current) / 1000);
  return (
    <div className="mx-auto flex w-full max-w-[560px] flex-col items-center gap-4 py-6 text-center" data-testid="soc-16" role="status" aria-live="polite">
      <span className="flex items-center gap-6" aria-hidden>
        <PetAvatar species={pet?.species === "dog" ? "dog" : "cat"} size={96} />
        <span className="grid size-24 place-items-center rounded-full bg-surface-sunken text-title text-ink-muted">?</span>
      </span>
      {timedOut ? (
        <>
          <h2 className="m-0 text-heading">{t("tutor_social:SOC-16.random_timeout")}</h2>
          <Button label={t("tutor_social:SOC-16.keep_looking")} onPress={() => setBase(Date.now())} testID="soc-16-keep" />
          <Button label={t("tutor_social:SOC-16.practise_solo")} variant="secondary" onPress={() => { leave("solo"); onSolo(); }} testID="soc-16-solo" />
          <Text variant="caption" tone="muted">{t("tutor_social:SOC-16.practise_solo_note")}</Text>
          <Button label={t("tutor_social:SOC-16.challenge_a_friend_instead")} variant="ghost" onPress={() => { leave("timeout"); onFriend(); }} testID="soc-16-friend" />
        </>
      ) : (
        <>
          <h2 className="m-0 text-heading">{t("tutor_social:SOC-16.finding")}</h2>
          <span className="text-caption text-ink-muted tabular-nums">{`${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`}</span>
          <Button label={t("tutor_social:SOC-16.cancel")} variant="ghost" onPress={() => { leave("cancelled"); onCancel(); }} testID="soc-16-cancel" />
        </>
      )}
    </div>
  );
}

// ── The duel room (SOC-16 waiting, SOC-17, SOC-18, SOC-19) ───────────────

/** A player's pet, or a neutral mark when they have none yet (never the viewer's own pet). */
function PlayerPet({ person, size, className }: { person: Parameters<typeof speciesOf>[0]; size: number; className?: string }) {
  const species = person?.avatar?.species;
  if (species) return <PetAvatar species={species} size={size} className={className} />;
  return (
    <span className={cx("inline-grid shrink-0 place-items-center", className ?? "text-ink-muted")} style={{ width: size, height: size }} aria-hidden>
      {/* The glyph's ring (stroke included) spans 208 of its 256 units: scaled so its outer edge matches a pet avatar's circle. */}
      <Icon name="UserCircle" weight="regular" className="size-[123%]" />
    </span>
  );
}

export function DuelRoom() {
  return (
    <Gated entry="duel">
      <Room />
    </Gated>
  );
}

/** `/social/duel/{code}`, the duel push's link (`/duel/{code}`): finds the duel by its code, then opens its room. */
export function DuelByCode() {
  return (
    <Gated entry="duel">
      <ByCode />
    </Gated>
  );
}

function ByCode() {
  const s = useServices();
  const { t } = useI18n();
  const navigate = useNavigate();
  const { code } = useParams({ from: "/social/duel/$code" });
  const q = useQuery({
    queryKey: [...sk.duel(code), "by-code"],
    queryFn: () => unwrap(s.client.GET("/v1/duels/code/{code}", { params: { path: { code } } }), s.client),
    retry: false,
  });
  useEffect(() => {
    if (q.data) void navigate({ to: "/duel/$duelId", params: { duelId: q.data.id }, replace: true });
  }, [q.data, navigate]);
  if (!q.isError) return <RouteLoading />;
  return <Page onBack={() => void navigate({ to: "/friends" })} testID="soc-19-missing"><EmptyState illustration="ui-search-empty" text={t("tutor_social:SOC-20.ended")} action={{ label: t("tutor_social:SOC-19.done"), onPress: () => void navigate({ to: "/friends" }) }} /></Page>;
}

/** Follows the duel channel by SSE and re-reads the duel on each event, reconnecting after `done`. */
function useDuelStream(id: string, on: boolean, onEvent: () => void) {
  const s = useServices();
  const handler = useRef(onEvent);
  handler.current = onEvent;
  useEffect(() => {
    if (!on) return;
    const ctrl = new AbortController();
    let after = 0;
    let timer: number | undefined;
    const run = async () => {
      try {
        const { response } = await s.client.GET("/v1/duels/{duel_id}/stream", { params: { path: { duel_id: id }, query: { after } }, parseAs: "stream", signal: ctrl.signal });
        if (!response.ok) throw new Error(`stream ${response.status}`);
        for await (const e of readSse(response, ctrl.signal)) {
          if (e.id) after = Math.max(after, Number(e.id) || 0);
          if (e.event !== "done") handler.current();
        }
      } catch {
        // Dropped: the poll keeps the room moving; reconnect below.
      }
      if (!ctrl.signal.aborted) timer = window.setTimeout(() => void run(), 1000);
    };
    void run();
    return () => {
      ctrl.abort();
      window.clearTimeout(timer);
    };
  }, [id, on, s]);
}

function Room() {
  const s = useServices();
  const { t } = useI18n();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { duelId } = useParams({ from: "/duel/$duelId" });
  const offset = useRef(0);
  const q = useQuery({
    queryKey: sk.duel(duelId),
    queryFn: async () => {
      const d = await unwrap(s.client.GET("/v1/duels/{duel_id}", { params: { path: { duel_id: duelId } } }), s.client);
      offset.current = Date.parse(d.server_time) - Date.now();
      return d;
    },
    refetchInterval: (query) => (query.state.data && ENDED.includes(query.state.data.status) ? false : 1000),
  });
  const ended = q.data ? ENDED.includes(q.data.status) : false;
  useDuelStream(duelId, !!q.data && !ended, () => void qc.invalidateQueries({ queryKey: sk.duel(duelId) }));
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now() + offset.current), 250);
    return () => window.clearInterval(id);
  }, []);
  if (q.isPending) return <RouteLoading />;
  if (q.isError) return <Page onBack={() => void navigate({ to: "/friends" })} testID="soc-19-missing"><EmptyState illustration="ui-search-empty" text={t("tutor_social:SOC-20.ended")} action={{ label: t("tutor_social:SOC-19.done"), onPress: () => void navigate({ to: "/friends" }) }} /></Page>;
  const d = q.data;
  const startAt = d.start_at ? Date.parse(d.start_at) : null;
  if (ended) return <Result d={d} />;
  if (d.status === "pending") return <Waiting d={d} now={now} />;
  if (startAt !== null && now < startAt) return <Countdown d={d} left={startAt - now} />;
  return <Live d={d} now={now} offset={offset.current} />;
}

const meOf = (d: Duel) => d.players.find((x) => x.is_me) ?? null;
const themOf = (d: Duel) => d.players.find((x) => !x.is_me) ?? null;

function Waiting({ d, now }: { d: Duel; now: number }) {
  // The invited friend (a `duel_challenge` push, the inbox, a duel link) answers here (SOC-20).
  if (meOf(d)?.role === "opponent") return <Invited d={d} now={now} />;
  return <Challenging d={d} now={now} />;
}

/** SOC-20 in the room: the challenger's pet, [Play now] (accept) and [Not now] (decline). */
function Invited({ d, now }: { d: Duel; now: number }) {
  const s = useServices();
  const pet = useAppStore((x) => x.pet);
  const { t } = useI18n();
  const p = usePending();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const online = useOnline();
  const them = themOf(d);
  const name = them ? personName(them.person, t) : "";
  const mode = d.mode === "async" ? "async" : "live";
  const answer = useMutation({
    mutationFn: (play: boolean) =>
      play
        ? unwrap(s.client.POST("/v1/duels/{duel_id}/accept", { params: { path: { duel_id: d.id } } }), s.client)
        : unwrap(s.client.POST("/v1/duels/{duel_id}/decline", { params: { path: { duel_id: d.id } } }), s.client).then(() => null),
    onSuccess: (out, play) => {
      s.analytics.track("duel_invite_response", { response: play ? "play" : "decline", mode });
      // Accepted: the room moves on to SOC-17 with the server's start time. Declined: back to Friends.
      if (out) qc.setQueryData(sk.duel(d.id), out);
      else void navigate({ to: "/friends" });
    },
    onError: (e) => toast.show(errorLine(errorCode(e), t, p), { tone: "error" }),
  });
  const hoursLeft = d.expires_at ? Math.max(1, Math.ceil((Date.parse(d.expires_at) - now) / 3_600_000)) : null;
  return (
    <Page onBack={() => void navigate({ to: "/friends" })} backIcon="X" testID="soc-20">
      <div className="mx-auto flex w-full max-w-[560px] flex-col items-center gap-4 py-6 text-center">
        {/* Both pets can be the same species, so each carries its name. */}
        <span className="flex items-start gap-6">
          {them && (
            <span className="flex w-28 flex-col items-center gap-2">
              <PlayerPet person={them.person} size={96} />
              <span className="max-w-full truncate text-label text-ink">{name}</span>
            </span>
          )}
          <span className="flex w-28 flex-col items-center gap-2">
            <PetAvatar species={pet?.species === "dog" ? "dog" : "cat"} size={96} />
            <span className="text-label text-ink">{t("tutor_social:SOC-12.you")}</span>
          </span>
        </span>
        <h1 className="m-0 text-title text-balance" data-testid="soc-20-title">{t("tutor_social:SOC-20.title", { name })}</h1>
        {mode === "async" && hoursLeft !== null && <p className="m-0 text-label text-ink-muted tabular-nums">{t("tutor_social:SOC-20.async_time", { h: hoursLeft })}</p>}
        <OfflineBanner />
        <div className="flex w-full max-w-[360px] flex-col gap-2">
          <Button label={t("tutor_social:SOC-20.play_now")} icon="Lightning" accessibilityLabel={`${t("tutor_social:SOC-20.play_now")}, ${name}`} disabled={!online || answer.isPending} loading={answer.isPending && answer.variables} onPress={() => answer.mutate(true)} testID="soc-20-play" />
          <Button label={t("tutor_social:SOC-20.not_now")} variant="ghost" accessibilityLabel={`${t("tutor_social:SOC-20.not_now")}, ${name}`} disabled={!online || answer.isPending} onPress={() => answer.mutate(false)} testID="soc-20-decline" />
        </div>
      </div>
    </Page>
  );
}

function Challenging({ d, now }: { d: Duel; now: number }) {
  const s = useServices();
  const pet = useAppStore((x) => x.pet);
  const { t } = useI18n();
  const p = usePending();
  const navigate = useNavigate();
  const them = themOf(d);
  const name = them ? personName(them.person, t) : "";
  const live = s.flags.get("duel.invite_live_seconds") * 1000;
  const since = useRef(now);
  const timedOut = d.invite_timed_out || now - since.current >= live;
  const sendAsync = useMutation({
    mutationFn: () => unwrap(s.client.POST("/v1/duels/{duel_id}/async", { params: { path: { duel_id: d.id } } }), s.client),
    onSuccess: () => {
      toast.show(t("tutor_social:SOC-16.challenge_sent_toast", { name }), { icon: "Check" });
      void navigate({ to: "/friends" });
    },
    onError: (e) => toast.show(errorLine(errorCode(e), t, p), { tone: "error" }),
  });
  const secs = Math.max(0, Math.floor((now - since.current) / 1000));
  return (
    <Page onBack={() => void navigate({ to: "/friends" })} backIcon="X" testID="soc-16-friend">
      <div className="mx-auto flex w-full max-w-[560px] flex-col items-center gap-4 py-6 text-center" role="status" aria-live="polite">
        <span className="flex items-center gap-6" aria-hidden>
          <PetAvatar species={pet?.species === "dog" ? "dog" : "cat"} size={96} />
          {them && <PlayerPet person={them.person} size={96} className="opacity-60 text-ink-muted" />}
        </span>
        {d.mode === "async" ? (
          <h2 className="m-0 text-heading">{t("tutor_social:SOC-19.async_waiting", { name })}</h2>
        ) : timedOut ? (
          <>
            <h2 className="m-0 text-heading">{t("tutor_social:SOC-16.friend_timeout", { name, h: s.flags.get("duel.async_ttl_hours") })}</h2>
            <Button label={t("tutor_social:SOC-16.send_challenge")} loading={sendAsync.isPending} onPress={() => sendAsync.mutate()} testID="soc-16-async" />
          </>
        ) : (
          <>
            <h2 className="m-0 text-heading">{t("tutor_social:SOC-16.waiting_for_friend", { name })}</h2>
            <span className="text-caption text-ink-muted tabular-nums">{`${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`}</span>
          </>
        )}
        <Button label={t("tutor_social:SOC-16.cancel")} variant="ghost" onPress={() => void navigate({ to: "/friends" })} testID="soc-16-back" />
      </div>
    </Page>
  );
}

/** SOC-17: 3, 2, 1, Go! from the server's `start_at`, so both players start together. */
function Countdown({ d, left }: { d: Duel; left: number }) {
  const { t } = useI18n();
  const me = meOf(d);
  const them = themOf(d);
  const n = Math.ceil(left / 1000);
  const shown = n > 3 ? t("tutor_social:SOC-17.get_ready") : n >= 1 ? String(n) : t("tutor_social:SOC-17.go");
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-8 bg-primary px-4 text-center text-on-primary" data-testid="soc-17">
      <PageMain id="main" className="flex w-full max-w-[720px] flex-col items-center gap-8">
        <div className="flex items-center justify-center gap-6">
          {me && <PlayerPet person={me.person} size={72} className="text-on-primary" />}
          {them && <PlayerPet person={them.person} size={72} className="text-on-primary" />}
        </div>
        <p className="m-0 text-heading">{them && me ? t("tutor_social:SOC-17.versus", { you: t("tutor_social:SOC-12.you"), opponent: personName(them.person, t) }) : t("tutor_social:SOC-18.solo_label")}</p>
        <p className="m-0 text-[7.5rem] leading-none font-extrabold tabular-nums" aria-live="assertive" data-testid="soc-17-count">
          {shown}
        </p>
        <p className="m-0 text-label">{t("tutor_social:SOC-15.rules.1", { count: d.question_count })}</p>
      </PageMain>
    </div>
  );
}

/** SOC-18: one question at a time; the opponent's choice is never shown before the reveal. */
function Live({ d, now, offset }: { d: Duel; now: number; offset: number }) {
  const s = useServices();
  const { t, locale } = useI18n();
  const p = usePending();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const online = useOnline();
  const me = meOf(d);
  const them = themOf(d);
  const name = them ? personName(them.person, t) : "";
  const cur = d.current;
  const keys = useRef<Record<number, string>>({});
  const [draft, setDraft] = useState<Answer | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [problem, setProblem] = useState(false);
  const mineNow = cur ? (d.my_answers ?? []).find((a) => a.index === cur.index) : undefined;
  const answered = Boolean(cur?.answered || mineNow);
  const revealed = mineNow?.key ? (mineNow.key as { option_ids?: string[] }).option_ids ?? null : null;
  useEffect(() => {
    setDraft(null);
    setProblem(false);
  }, [cur?.index]);
  const question = useMemo(() => {
    if (!cur) return null;
    const base = localizeQuestion(cur.body, locale);
    return { ...base, answer: { option_ids: revealed ?? [] } } as typeof base;
  }, [cur, locale, revealed]);
  const bundle = useMemo(() => stubBundle(locale, question ? [question] : []), [locale, question]);
  const send = useMutation({
    mutationFn: (optionIds: string[]) => {
      if (!cur) throw new Error("no question");
      keys.current[cur.index] ??= newIdempotencyKey();
      return unwrap(s.client.POST("/v1/duels/{duel_id}/answers", { params: { path: { duel_id: d.id }, header: { "Idempotency-Key": keys.current[cur.index] ?? "" } }, body: { question_id: cur.question_id, option_ids: optionIds, client_ms: Math.max(0, now - Date.parse(cur.opens_at)) } }), s.client);
    },
    onSuccess: (out) => qc.setQueryData(sk.duel(d.id), out.duel),
    onError: (e) => {
      setProblem(true);
      if (errorCode(e) !== "question_closed") toast.show(errorLine(errorCode(e), t, p), { tone: "error" });
    },
  });
  const choose = (a: Answer | null) => {
    if (answered || send.isPending) return;
    setDraft(a);
    if (a?.kind === "options" && a.optionIds.length > 0) send.mutate(a.optionIds);
  };
  // Number keys 1 to 4 pick options (web).
  useEffect(() => {
    const opts = (question as { options?: { id: string }[] } | null)?.options ?? [];
    const onKey = (e: KeyboardEvent) => {
      const i = Number(e.key) - 1;
      const o = opts[i];
      if (o && !e.metaKey && !e.ctrlKey && !e.altKey) choose({ kind: "options", optionIds: [o.id] });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  const leave = useMutation({
    mutationFn: () => unwrap(s.client.POST("/v1/duels/{duel_id}/leave", { params: { path: { duel_id: d.id } } }), s.client),
    onSuccess: (out) => qc.setQueryData(sk.duel(d.id), out),
    onError: (e) => toast.show(errorLine(errorCode(e), t, p), { tone: "error" }),
  });
  const dots = (len: number, f: (i: number) => "open" | "answered" | "right" | "wrong") => Array.from({ length: len }, (_, i) => f(i));
  const myDots = dots(d.question_count, (i) => {
    const a = (d.my_answers ?? []).find((x) => x.index === i);
    if (!a) return "open";
    if (a.key === null || a.key === undefined) return "answered";
    return a.correct ? "right" : "wrong";
  });
  const theirDots = dots(d.question_count, (i) => (cur && (i < cur.index || (i === cur.index && them?.answered_current)) ? "answered" : "open"));
  const closes = cur ? Date.parse(cur.closes_at) - offset : 0;
  return (
    <div className="flex min-h-dvh flex-col bg-bg" data-testid="soc-18">
      <div className="mx-auto flex w-full max-w-[720px] flex-1 flex-col gap-4 px-4 pb-8">
        <header className="flex min-h-14 items-center gap-2">
          <Button label={t("tutor_social:SOC-18.leave")} icon="SignOut" variant="destructive" size="sm" onPress={() => setLeaving(true)} testID="soc-18-leave" />
          <span className="flex-1 text-center text-label font-bold text-ink tabular-nums" data-testid="soc-18-count">
            {cur ? t("tutor_social:SOC-18.question_count", { n: cur.index + 1, count: d.question_count }) : ""}
          </span>
          {cur && !answered && <Timer mode="countdown" endsAt={closes} warnAtMs={5000} size="compact" announce="warnings" hideCaption testID="soc-18-timer" />}
        </header>
        <PageMain id="main" className={cx("flex flex-col gap-4", (!online || them?.away) && "pb-28")}>
          {me && (
            <DuelScoreBar
              count={d.question_count}
              you={{ name: t("tutor_social:SOC-12.you"), avatar: { species: speciesOf(me.person) }, score: me.score ?? 0, answers: myDots }}
              // No `dropped` here: its extra caption line would push the options down mid-question; the banner below says it.
              opponent={them ? { name, avatar: { species: speciesOf(them.person) }, score: them.score ?? 0, answers: theirDots } : undefined}
              testID="soc-18-score"
            />
          )}
          {question ? (
            <PlayerProvider value={{ t, bundle, contentBaseUrl: contentUrl(s.contentBaseUrl, ""), online }}>
              <div className="rounded-card bg-surface p-4 shadow-card" data-testid="soc-18-question">
                <QuestionView q={question} passage={null} draft={draft ?? (mineNow && revealed ? null : draft)} onDraft={choose} locked={answered || send.isPending} reveal={revealed ? "final" : "none"} struck={[]} />
              </div>
            </PlayerProvider>
          ) : (
            <RouteLoading />
          )}
          <div aria-live="polite" className="min-h-6 text-center text-label" data-testid="soc-18-status">
            {revealed && mineNow ? (
              <span className={cx("inline-flex items-center gap-2", mineNow.correct ? "text-success-text" : "text-ink-muted")}>
                <Icon name={mineNow.correct ? "CheckCircle" : "XCircle"} size={20} weight="fill" />
                {mineNow.correct ? t("tutor_social:SOC-18.correct") : t("tutor_social:SOC-18.not_this_time")}
              </span>
            ) : answered && them ? (
              <span className="text-ink-muted">{t("tutor_social:SOC-18.waiting", { name })}</span>
            ) : problem ? (
              <span className="text-ink-muted">{t("tutor_social:SOC-18.time_up")}</span>
            ) : null}
          </div>
        </PageMain>
      </div>
      {/* Connection banners float over the page foot, so they never move the options under a finger. */}
      {(!online || them?.away) && (
        <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex justify-center px-4 pb-[max(16px,env(safe-area-inset-bottom))]">
          <div className="flex w-full max-w-[720px] flex-col gap-2">
            {!online && <Banner tone="offline" icon="WifiSlash" text={t("tutor_social:SOC-18.reconnecting_you")} />}
            {them?.away && <Banner tone="warning" icon="WifiSlash" text={t("tutor_social:SOC-18.opponent_dropped", { name })} testID="soc-18-dropped" />}
          </div>
        </div>
      )}
      <Dialog
        open={leaving}
        onOpenChange={setLeaving}
        title={t("tutor_social:SOC-18.leave")}
        description={them ? t("tutor_social:SOC-18.leave_confirm", { name }) : undefined}
        confirm={{ label: t("tutor_social:SOC-18.leave_confirm_buttons.2"), destructive: true, onPress: () => { setLeaving(false); if (them) leave.mutate(); else void navigate({ to: "/friends" }); } }}
        cancel={{ label: t("tutor_social:SOC-18.leave_confirm_buttons.1"), onPress: () => setLeaving(false) }}
        testID="soc-18-leave-confirm"
      />
    </div>
  );
}

/** SOC-19: both pets, the score, XP, the review list, and report on the opponent card. */
function Result({ d }: { d: Duel }) {
  const s = useServices();
  const { t } = useI18n();
  const p = usePending();
  const navigate = useNavigate();
  const online = useOnline();
  const me = meOf(d);
  const them = themOf(d);
  const name = them ? personName(them.person, t) : "";
  const r = d.result;
  const solo = d.relation === "solo";
  const [person, setPerson] = useState<PersonTarget | null>(null);
  const [report, setReport] = useState(false);
  const logged = useRef(false);
  const correct = (d.my_answers ?? []).filter((a) => a.correct).length;
  useEffect(() => {
    if (logged.current) return;
    logged.current = true;
    if (solo) s.analytics.track("duel_solo_finished", { correct });
    else
      s.analytics.track("duel_finished", {
        relation: d.relation,
        mode: d.mode === "async" ? "async" : "live",
        correct,
        result: d.status === "expired" ? "expired" : r?.abandoned_by_me ? "quit" : r?.abandoned_by_them ? "opponent_quit" : r?.winner === "me" ? "win" : r?.winner === "them" ? "loss" : "draw",
        abandoned: r?.abandoned_by_me ? "me" : r?.abandoned_by_them ? "them" : "none",
      });
  }, [s, solo, correct, d, r]);
  const title = solo
    ? t("tutor_social:SOC-19.solo_result", { a: correct, count: d.question_count })
    : d.status === "expired" || d.status === "declined"
      ? t("tutor_social:SOC-19.expired")
      : r?.abandoned_by_me
        ? t("tutor_social:SOC-19.you_left", { name })
        : r?.abandoned_by_them
          ? t("tutor_social:SOC-19.opponent_left", { name })
          : r?.winner === "me"
            ? t("tutor_social:SOC-19.won")
            : r?.winner === "them"
              ? t("tutor_social:SOC-19.lost", { name })
              : t("tutor_social:SOC-19.draw");
  const rematch = useMutation({
    mutationFn: () => unwrap(s.client.POST("/v1/duels/{duel_id}/rematch", { params: { path: { duel_id: d.id } } }), s.client),
    onSuccess: (out) => {
      s.analytics.track("duel_rematch", { accepted: "asked" });
      void navigate({ to: "/duel/$duelId", params: { duelId: out.rematch?.duel_id ?? out.id } });
    },
    onError: (e) => toast.show(errorLine(errorCode(e), t, p), { tone: "error" }),
  });
  return (
    <Page onBack={() => void navigate({ to: "/friends" })} backIcon="X" width="lg" testID="soc-19">
      <div className="grid gap-6 min-[600px]:grid-cols-2" data-state={r?.winner ?? d.status}>
        <div className="flex flex-col items-center gap-4 text-center">
          <span className="flex items-end justify-center gap-6" aria-hidden>
            {me && <PlayerPet person={me.person} size={112} />}
            {them && <PlayerPet person={them.person} size={112} />}
          </span>
          <h1 className="m-0 text-display" data-testid="soc-19-title">
            {title}
          </h1>
          {!solo && me && them && (
            <p className="m-0 text-display tabular-nums" aria-label={`${me.score ?? 0} – ${them.score ?? 0}`} data-testid="soc-19-score">
              {me.score ?? 0} – {them.score ?? 0}
            </p>
          )}
          {r && r.xp_earned > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-streak-tint px-3 py-1 text-label font-bold text-streak-text tabular-nums" data-testid="soc-19-xp">
              <Icon name="Lightning" size={20} weight="fill" />
              {t("tutor_social:SOC-19.xp", { xp: r.xp_earned })}
            </span>
          )}
          {r?.not_counted && <Text tone="muted">{t("tutor_social:SOC-19.not_counted_flagged")}</Text>}
          {them && (
            <div className="flex w-full items-center gap-3 rounded-card bg-surface p-3 text-start shadow-card" data-testid="soc-19-opponent">
              <button type="button" onClick={() => setPerson({ person: them.person, context: "duel" })} className="flex min-w-0 flex-1 items-center gap-3 text-start focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-primary">
                <PlayerPet person={them.person} size={40} />
                <span className="break-words text-label font-bold text-ink">{name}</span>
              </button>
              <Button label={t("tutor_social:SOC-19.report")} variant="ghost" size="sm" icon="Flag" onPress={() => setReport(true)} testID="soc-19-report" />
            </div>
          )}
        </div>
        <div className="flex flex-col gap-4">
          <ol className="m-0 flex list-none flex-col divide-y divide-line overflow-hidden rounded-card bg-surface p-0 shadow-card" data-testid="soc-19-review">
            {Array.from({ length: d.question_count }, (_, i) => {
              const a = (d.my_answers ?? []).find((x) => x.index === i);
              return (
                <li key={i} className="flex min-h-12 items-center gap-3 px-4">
                  <span className="flex-1 text-label text-ink tabular-nums">{p("SOC-19.question_row", { n: i + 1 })}</span>
                  <span className={cx("inline-flex items-center gap-1 text-label", a?.correct ? "text-success-text" : "text-ink-muted")}>
                    <Icon name={a?.correct ? "CheckCircle" : "XCircle"} size={20} weight="fill" />
                    {a?.correct ? t("tutor_social:SOC-18.correct") : a ? t("tutor_social:SOC-18.not_this_time") : t("tutor_social:SOC-18.time_up")}
                  </span>
                </li>
              );
            })}
          </ol>
          {d.rematch?.available && !solo && <Button label={t("tutor_social:SOC-19.rematch")} disabled={!online} loading={rematch.isPending} onPress={() => rematch.mutate()} testID="soc-19-rematch" />}
          <Button label={solo ? t("tutor_social:SOC-19.solo_buttons.1") : t("tutor_social:SOC-19.new_opponent")} variant={d.rematch?.available ? "secondary" : "primary"} onPress={() => void navigate({ to: "/friends/duel" })} testID="soc-19-new" />
          <Button label={t("tutor_social:SOC-19.done")} variant="ghost" onPress={() => void navigate({ to: "/friends" })} testID="soc-19-done" />
        </div>
      </div>
      <OfflineBanner />
      <PersonSheet target={person} onClose={() => setPerson(null)} />
      {report && them?.person.user_id && <ReportSheet target={{ kind: "person", userId: them.person.user_id, name, context: "duel" }} onClose={() => setReport(false)} />}
    </Page>
  );
}
