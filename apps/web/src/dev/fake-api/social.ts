/**
 * FAKE API, social and "Link a teen" (dev and e2e builds only), shaped like apps/api's
 * routes/social.py, leagues.py, duels.py, shared_decks.py and the guardian link requests. Every
 * response is typed against `Schemas`, so a change in the API's models fails the typecheck here.
 *
 * Other people are fixtures with labelled names ("Fixture friend 1"); nothing here is study
 * content. Duel questions are read from the published fixture practice bundles, both languages.
 * Numbers (streaks, XP, scores) are made up by simple rules for dev and e2e only.
 *
 * State is kept per user in its own localStorage key (`smriti.fake-api.social.v1`). Dev switch:
 * `localStorage["smriti.fake-api.social"] = "pending"` shows a minor's consent as pending, and
 * `"no_match"` keeps the random duel queue waiting.
 */
import { http, HttpResponse, type RequestHandler } from "msw";
import type { Schemas } from "@smriti/api-client";
import { FIXTURE_PROFILE } from "./fixtures";
import type { Phase2Context } from "./phase2";
import { computeState, type FakeUser } from "./state";

type S = Schemas;
type Reaction = S["ReactionIn"]["reaction"];
type Params = Record<string, string | readonly string[] | undefined>;

const problem = (status: number, code: string, extra: Record<string, unknown> = {}) =>
  HttpResponse.json({ type: code, title: code, status, code, ...extra }, { status, headers: { "Content-Type": "application/problem+json" } });
const none = () => new HttpResponse(null, { status: 204 });
const rid = () => crypto.randomUUID();
const iso = (ms: number) => new Date(ms).toISOString();
const DAY = 86_400_000;

// ── Fixture people (labelled fixture text) ─────────────────────────────────

interface Fx {
  id: string;
  name: string;
  species: "cat" | "dog";
  streak: number;
  studied: boolean;
  xp: number;
  tier: number;
  handle?: string;
  code?: string;
}
const pid = (n: number) => `00000000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`;
export const FX_FRIEND_1 = pid(1);
export const FX_FRIEND_2 = pid(2);
export const FX_REQUESTER = pid(3);
export const FX_INVITER = pid(4);
export const FX_ADULT = pid(5);
export const FX_INVITE_CODE = "fxinvite1";
const PEOPLE: Fx[] = [
  { id: FX_FRIEND_1, name: "Fixture friend 1", species: "cat", streak: 12, studied: true, xp: 640, tier: 3 },
  { id: FX_FRIEND_2, name: "Fixture friend 2", species: "dog", streak: 4, studied: false, xp: 220, tier: 3 },
  { id: FX_REQUESTER, name: "Fixture requester", species: "dog", streak: 7, studied: true, xp: 300, tier: 2 },
  { id: FX_INVITER, name: "Fixture inviter", species: "cat", streak: 2, studied: false, xp: 90, tier: 1, code: FX_INVITE_CODE },
  { id: FX_ADULT, name: "Fixture adult", species: "dog", streak: 20, studied: true, xp: 900, tier: 4, handle: "fixture_adult" },
  ...Array.from({ length: 24 }, (_, i): Fx => ({ id: pid(10 + i), name: `Fixture player ${i + 1}`, species: i % 2 ? "dog" : "cat", streak: (i * 3) % 15, studied: i % 3 === 0, xp: 1200 - i * 45, tier: 3 })),
];
const fx = (id: string) => PEOPLE.find((p) => p.id === id);

// ── Per-user state ─────────────────────────────────────────────────────────

interface FakeDuel {
  id: string;
  code: string;
  mode: S["DuelState"]["mode"];
  relation: S["DuelState"]["relation"];
  status: S["DuelState"]["status"];
  opponent: string | null;
  createdAt: number;
  startAt: number | null;
  qs: { id: string; body: Record<string, unknown>; key: string[] }[];
  cur: number;
  opensAt: number;
  revealAt: number | null;
  mine: Record<number, { option: string | null; correct: boolean; points: number }>;
  theirs: Record<number, { correct: boolean; points: number }>;
  events: S["DuelEventOut"][];
  leftByMe: boolean;
}
interface Social {
  handle: string;
  nickname: string;
  discoverable: boolean;
  presence: boolean;
  boardSchool: boolean;
  boardCity: boolean;
  firstVisit: boolean;
  optOut: boolean;
  joined: boolean;
  friends: Record<string, string>;
  incoming: string[];
  outgoing: string[];
  blocked: string[];
  inbox: { kind: S["InboxItem"]["kind"]; id: string; sender: string; preset: string | null; at: string; unread: boolean }[];
  reactions: Record<string, Reaction>;
  duos: Record<string, { partner: string; status: S["DuoOut"]["status"]; byMe: boolean; streak: number; best: number; meToday: boolean; partnerToday: boolean; started: string | null }>;
  squads: Record<string, { name: string; crest: string | null; exam: string | null; code: string; members: string[]; role: "owner" | "admin" | "member" }>;
  duels: Record<string, FakeDuel>;
  queue: { since: number; polls: number } | null;
  sent: Record<string, number>;
  helpful: string[];
  copied: string[];
  resultSeen: boolean;
  shares?: Record<string, string>;
}
interface LinkReq {
  id: string;
  guardian: string;
  teen: string | null;
  email: string | null;
  code: string;
  scopes: S["LinkRequestCreated"]["scopes"];
  status: S["GuardianLinkRequestOut"]["status"];
  created: number;
  expires: number;
  consentId: string | null;
}
interface Store {
  users: Record<string, Social>;
  links: LinkReq[];
  keys: Record<string, unknown>;
}

const STORE_KEY = "smriti.fake-api.social.v1";
function loadStore(): Store {
  try {
    const raw = globalThis.localStorage?.getItem(STORE_KEY);
    if (raw) return JSON.parse(raw) as Store;
  } catch {
    /* fresh */
  }
  return { users: {}, links: [], keys: {} };
}
const mode = () => {
  try {
    return globalThis.localStorage?.getItem("smriti.fake-api.social") ?? "";
  } catch {
    return "";
  }
};

const DUO_D0 = "00000000-0000-4000-8000-0000000002d0";
const SQUAD_CODE = "fxsquad1";
const DECKS: (Omit<S["SharedDeckRow"], "i_found_helpful"> & { cards: S["SampleCard"][] })[] = [
  { code: "fxdeck01", title: "Fixture deck 1", card_count: 12, shared_by: "friend", helpful: 4, topic_id: "fx.chapter-a.topic-a", cards: [1, 2, 3].map((n) => ({ front: `Fixture front ${n}`, back: `Fixture back ${n}` })) },
  { code: "fxdeck02", title: "Fixture deck 2", card_count: 8, shared_by: "friend", helpful: 1, topic_id: null, cards: [1, 2, 3].map((n) => ({ front: `Fixture front ${n}`, back: `Fixture back ${n}` })) },
];
const QUESTION_COUNT = 5;
const QUESTION_SECONDS = 15;

export function createSocialHandlers(ctx: Phase2Context): RequestHandler[] {
  const { url, authed, unauthorized, now } = ctx;
  const store = loadStore();
  const save = () => {
    try {
      globalThis.localStorage?.setItem(STORE_KEY, JSON.stringify(store));
    } catch {
      /* memory only */
    }
  };
  const day = () => new Date(now()).toISOString().slice(0, 10);
  const band = (u: FakeUser) => computeState(u, now()).profile?.age_band ?? null;

  const state = (u: FakeUser): Social =>
    (store.users[u.id] ??= {
      handle: `learner_${u.id.slice(0, 6)}`,
      nickname: "Fixture nickname 7",
      discoverable: band(u) === "18p",
      presence: false,
      boardSchool: false,
      boardCity: false,
      firstVisit: true,
      optOut: false,
      joined: false,
      friends: { [FX_FRIEND_1]: iso(now() - 30 * DAY), [FX_FRIEND_2]: iso(now() - 10 * DAY) },
      incoming: [FX_REQUESTER],
      outgoing: [],
      blocked: [],
      inbox: [
        { kind: "friend_request", id: FX_REQUESTER, sender: FX_REQUESTER, preset: null, at: iso(now() - 3_600_000), unread: true },
        { kind: "duo_invite", id: DUO_D0, sender: FX_FRIEND_2, preset: null, at: iso(now() - 7_200_000), unread: true },
        { kind: "cheer", id: rid(), sender: FX_FRIEND_1, preset: "message_2", at: iso(now() - 9_000_000), unread: true },
      ],
      reactions: {},
      duos: { [DUO_D0]: { partner: FX_FRIEND_2, status: "invited", byMe: false, streak: 0, best: 0, meToday: false, partnerToday: false, started: null } },
      squads: {},
      duels: {},
      queue: null,
      sent: {},
      helpful: [],
      copied: [],
      resultSeen: false,
    });

  /** B4 in order: guest, age, little learner, then the guardian's consent for minors. */
  const gateState = (u: FakeUser): S["Gate"]["state"] => {
    if (u.isAnonymous) return "guest";
    const b = band(u);
    if (b === null) return "age_unknown";
    if (b === "u10") return "little_learner";
    if (b === "18p" || u.guardianConsent) return "ok";
    if (mode() === "pending") return "consent_pending";
    return b === "10_12" ? "u13_no_scope" : "minor_no_consent";
  };
  const features = (u: FakeUser): S["Gate"]["features"] => {
    if (gateState(u) !== "ok") return [];
    return band(u) === "10_12" ? ["friends", "friend_duel", "cheer"] : ["friends", "search", "league", "squad", "duo", "random_duel", "friend_duel", "cheer", "share_deck"];
  };
  /** The gate every social route runs: a user, or the error SOC-02 would explain. */
  const member = (request: Request): { u: FakeUser; s: Social } | Response => {
    const u = authed(request);
    if (!u) return unauthorized();
    const g = gateState(u);
    if (g === "guest") return problem(401, "login_required", { reason: "social" });
    if (g === "age_unknown") return problem(403, "age_required");
    if (g === "little_learner") return problem(403, "social_not_available");
    if (g !== "ok") return problem(403, "guardian_consent_required", { scope: "social" });
    return { u, s: state(u) };
  };
  const adult = (u: FakeUser) => band(u) === "18p";

  const person = (id: string, viewer: { u: FakeUser; s: Social }): S["Person"] => {
    if (viewer.s.blocked.includes(id)) return { user_id: id, name: { kind: "hidden", text: null }, avatar: null, is_self: false, can_add_friend: false };
    const p = fx(id);
    if (!p) return { user_id: id, name: { kind: "deleted", text: null }, avatar: null, is_self: false, can_add_friend: false };
    const friend = id in viewer.s.friends;
    return { user_id: id, name: { kind: "display_name", text: p.name }, avatar: { species: p.species, outfit_ids: [] }, is_self: false, can_add_friend: adult(viewer.u) && !friend && !viewer.s.outgoing.includes(id) };
  };
  const self = (v: { u: FakeUser; s: Social }): S["Person"] => {
    const pet = computeState(v.u, now()).pet;
    const species = pet?.species === "dog" ? "dog" : "cat";
    return { user_id: v.u.id, name: { kind: adult(v.u) ? "display_name" : "nickname", text: adult(v.u) ? (v.u.name ?? "Fixture you") : v.s.nickname }, avatar: { species, outfit_ids: [] }, is_self: true, can_add_friend: false };
  };
  const friendRow = (id: string, v: { u: FakeUser; s: Social }): S["FriendRow"] => {
    const p = fx(id);
    const duo = Object.entries(v.s.duos).find(([, d]) => d.partner === id && d.status !== "ended");
    return { person: person(id, v), since: v.s.friends[id] ?? null, streak: p?.streak ?? 0, studied_today: p?.studied ?? false, duo_id: duo?.[0] ?? null };
  };
  const friendIds = (v: { s: Social }) => Object.keys(v.s.friends).filter((id) => !v.s.blocked.includes(id));
  const removeFriend = (v: { s: Social }, id: string) => {
    delete v.s.friends[id];
    for (const d of Object.values(v.s.duos)) if (d.partner === id) d.status = "ended";
  };

  const meOut = (v: { u: FakeUser; s: Social }): S["Me"] => ({
    handle: v.s.handle,
    public_name: self(v).name,
    discoverable: v.s.discoverable,
    league_opt_out: v.s.optOut,
    presence_visible: v.s.presence,
    board_school: v.s.boardSchool,
    board_city: v.s.boardCity,
    handle_change_after: null,
  });

  // ── League (B6): one cohort of fixture players plus the student ───────────
  const weekStart = () => {
    const d = new Date(now());
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return d;
  };
  const myXp = (u: FakeUser) => u.events.filter((e) => Date.parse(e.occurred_at) >= weekStart().getTime()).reduce((a, e) => a + (typeof (e.payload as { xp?: unknown }).xp === "number" ? ((e.payload as { xp: number }).xp) : 0), 0) + 150;
  const tierName = (tier: number): S["TierName"] => [{ en: "Seed", hi: "बीज" }, { en: "Sprout", hi: "अंकुर" }, { en: "Leaf", hi: "पत्ती" }, { en: "Bud", hi: "कली" }][tier - 1] ?? { en: "Leaf", hi: "पत्ती" };
  const league = (v: { u: FakeUser; s: Social }): S["League"] => {
    const start = weekStart();
    const closes = new Date(start.getTime() + 7 * DAY - 60_000);
    const base = { week_start: start.toISOString().slice(0, 10), closes_at: closes.toISOString(), tier: 3, tier_name: tierName(3), exam_group: FIXTURE_PROFILE, promote_count: 7, demote_count: 5, updated_at: iso(now() - 5 * 60_000), best_week: { xp: 820, tier: 2 }, my_xp: myXp(v.u) };
    if (v.s.optOut) return { ...base, state: "opted_out" };
    if (!adult(v.u) && !v.s.joined) return { ...base, state: "join_available" };
    const people = PEOPLE.filter((p) => p.tier === 3 && !v.s.blocked.includes(p.id)).map((p) => ({ id: p.id, xp: p.xp }));
    const all = [...people, { id: v.u.id, xp: myXp(v.u) }].sort((a, b) => b.xp - a.xp);
    const rows: S["LeagueRow"][] = all.map((r, i) => ({ rank: i + 1, person: r.id === v.u.id ? self(v) : person(r.id, v), xp: r.xp, zone: i < 7 ? "promote" : i >= all.length - 5 ? "demote" : "safe" }));
    const mine = rows.find((r) => r.person.is_self);
    return { ...base, state: "in_cohort", my_xp: mine?.xp ?? 0, my_rank: mine?.rank ?? null, rows };
  };

  // ── Duels (B10): the server keeps the clock; a fixture opponent answers ────
  async function duelQuestions(): Promise<FakeDuel["qs"]> {
    const out: FakeDuel["qs"] = [];
    try {
      const m = {
        en: (await ctx.loadContent(`manifests/${FIXTURE_PROFILE}.en.json`)) as { topics: Record<string, { bundles: Record<string, { path: string }> }> },
        hi: (await ctx.loadContent(`manifests/${FIXTURE_PROFILE}.hi.json`)) as { topics: Record<string, { bundles: Record<string, { path: string }> }> },
      };
      for (const topic of Object.keys(m.en.topics).sort()) {
        const en = m.en.topics[topic]?.bundles.practice?.path;
        const hi = m.hi.topics[topic]?.bundles.practice?.path;
        if (!en || !hi) continue;
        const be = (await ctx.loadContent(en)) as { questions: Record<string, Record<string, unknown>> };
        const bh = (await ctx.loadContent(hi)) as { questions: Record<string, Record<string, unknown>> };
        for (const [id, q] of Object.entries(be.questions)) {
          if (q.type !== "mcq_single" || out.length >= QUESTION_COUNT) continue;
          const both = bilingual(q, bh.questions[id] ?? q) as Record<string, unknown>;
          const key = ((q.answer as { option_ids?: string[] } | undefined)?.option_ids ?? []).slice();
          for (const hidden of ["answer", "solution", "hints", "use", "exam_styles"]) delete both[hidden];
          out.push({ id, body: both, key });
        }
      }
    } catch {
      /* no fixture content: the duel can't start */
    }
    return out;
  }
  const event = (d: FakeDuel, kind: string, payload: Record<string, unknown>, at = now()) => d.events.push({ id: d.events.length + 1, kind, payload, created_at: iso(at) });
  /** Moves a duel along the clock: accept, start, the opponent's answers, reveal, next, finish. */
  const advance = (d: FakeDuel) => {
    const t = now();
    if (d.status === "pending" && d.relation === "friend" && t - d.createdAt > 1500) {
      d.status = "live";
      d.startAt = t + 3000;
      event(d, "started", { start_at: iso(d.startAt) });
    }
    if (d.status !== "live" || d.startAt === null || t < d.startAt) return;
    if (d.cur < 0) {
      d.cur = 0;
      d.opensAt = d.startAt;
      event(d, "question", { index: 0 }, d.opensAt);
    }
    for (let guard = 0; guard < QUESTION_COUNT * 3 && d.status === "live"; guard++) {
      const i = d.cur;
      const closes = d.opensAt + QUESTION_SECONDS * 1000;
      if (d.opponent && !d.leftByMe && !d.theirs[i] && t >= d.opensAt + 2000) {
        const correct = i % 2 === 0;
        d.theirs[i] = { correct, points: correct ? 10 : 0 };
        event(d, "answered", { index: i, by: "them" }, d.opensAt + 2000);
      }
      const done = (d.mine[i] || d.leftByMe) && (!d.opponent || d.theirs[i]);
      if (d.revealAt === null && (done || t >= closes)) {
        d.revealAt = done ? t : closes;
        event(d, "reveal", { index: i }, d.revealAt);
      }
      if (d.revealAt === null || t < d.revealAt + 1500) return;
      if (i + 1 >= d.qs.length) {
        d.status = d.leftByMe ? "abandoned" : "finished";
        event(d, "finished", {});
        return;
      }
      d.cur = i + 1;
      d.opensAt = d.revealAt + 1500;
      d.revealAt = null;
      event(d, "question", { index: d.cur }, d.opensAt);
    }
  };
  const sum = (xs: Record<number, { points: number }>) => Object.values(xs).reduce((a, x) => a + x.points, 0);
  const duelOut = (d: FakeDuel, v: { u: FakeUser; s: Social }): S["DuelState"] => {
    advance(d);
    const ended = d.status === "finished" || d.status === "abandoned" || d.status === "expired";
    const revealed = (i: number) => ended || i < d.cur || (i === d.cur && d.revealAt !== null);
    const shown = (xs: Record<number, { points: number }>) => sum(Object.fromEntries(Object.entries(xs).filter(([i]) => revealed(Number(i)))));
    const myCorrect = Object.entries(d.mine).filter(([i, a]) => revealed(Number(i)) && a.correct).length;
    const theirCorrect = Object.entries(d.theirs).filter(([i, a]) => revealed(Number(i)) && a.correct).length;
    const players: S["DuelPlayer"][] = [{ person: self(v), role: "challenger", is_me: true, score: shown(d.mine), correct: myCorrect, answered_current: Boolean(d.mine[d.cur]), away: false, finished: ended }];
    if (d.opponent) players.push({ person: person(d.opponent, v), role: "opponent", is_me: false, score: shown(d.theirs), correct: theirCorrect, answered_current: Boolean(d.theirs[d.cur]), away: false, finished: ended });
    const q = d.status === "live" && d.cur >= 0 ? d.qs[d.cur] : undefined;
    const a = sum(d.mine);
    const b = sum(d.theirs);
    return {
      id: d.id,
      code: d.code,
      mode: d.mode,
      relation: d.relation,
      status: d.status,
      exam_profile_id: FIXTURE_PROFILE,
      subject_id: "fx",
      question_count: d.qs.length,
      question_seconds: QUESTION_SECONDS,
      start_at: d.startAt ? iso(d.startAt) : null,
      expires_at: null,
      server_time: iso(now()),
      invite_timed_out: false,
      players,
      current: q ? { index: d.cur, question_id: q.id, body: q.body, opens_at: iso(d.opensAt), closes_at: iso(d.opensAt + QUESTION_SECONDS * 1000), answered: Boolean(d.mine[d.cur]) } : null,
      my_answers: Object.entries(d.mine).map(([i, x]) => ({ index: Number(i), question_id: d.qs[Number(i)]?.id ?? "", correct: x.correct, points: x.points, key: revealed(Number(i)) ? { option_ids: d.qs[Number(i)]?.key ?? [] } : null })),
      result: ended ? { winner: d.leftByMe ? "them" : !d.opponent ? "none" : a > b ? "me" : a < b ? "them" : "draw", xp_earned: d.mode === "solo" ? 0 : Math.round(a / 2), not_counted: false, abandoned_by_me: d.leftByMe, abandoned_by_them: false } : null,
      rematch: ended && d.opponent ? { available: false, requested_by_me: false, requested_by_them: false, open_until: null, duel_id: null } : null,
      last_event_id: d.events.length,
    };
  };
  const newDuel = async (opponent: string | null, relation: FakeDuel["relation"], status: FakeDuel["status"]): Promise<FakeDuel | null> => {
    const qs = await duelQuestions();
    if (qs.length === 0) return null;
    const t = now();
    return { id: rid(), code: rid().slice(0, 8), mode: relation === "solo" ? "solo" : "live", relation, status, opponent, createdAt: t, startAt: status === "live" ? t + 3000 : null, qs, cur: -1, opensAt: 0, revealAt: null, mine: {}, theirs: {}, events: [], leftByMe: false };
  };
  const listItem = (d: FakeDuel, v: { u: FakeUser; s: Social }): S["DuelListItem"] => {
    const out = duelOut(d, v);
    return { id: d.id, code: d.code, mode: d.mode, relation: d.relation, status: d.status, opponent: d.opponent ? person(d.opponent, v) : null, created_at: iso(d.createdAt), winner: out.result?.winner ?? null, my_turn: false };
  };

  const duoOut = (id: string, v: { u: FakeUser; s: Social }): S["DuoOut"] | null => {
    const d = v.s.duos[id];
    if (!d) return null;
    return { id, partner: person(d.partner, v), status: d.status, invited_by_me: d.byMe, shared_streak: d.streak, best_streak: d.best, me_today: d.meToday, partner_today: d.partnerToday, started_at: d.started };
  };
  const squadOut = (id: string, v: { u: FakeUser; s: Social }): S["SquadOut"] | null => {
    const sq = v.s.squads[id];
    if (!sq) return null;
    const members: S["SquadMember"][] = [
      { person: self(v), role: sq.role, studied_today: true, week_xp: myXp(v.u) },
      ...sq.members.map((m): S["SquadMember"] => ({ person: person(m, v), role: "member", studied_today: fx(m)?.studied ?? false, week_xp: fx(m)?.xp ?? 0 })),
    ].sort((a, b) => b.week_xp - a.week_xp);
    return { id, name: sq.name, crest_id: sq.crest, exam_profile_id: sq.exam, invite_code: sq.code, my_role: sq.role, members, member_count: members.length, max_members: 20, quest: { quest_id: "fx-quest", target: 500, progress: Math.min(500, members.reduce((a, m) => a + m.week_xp, 0) % 500), completed: false } };
  };

  const json = async <T>(request: Request): Promise<T> => (await request.json().catch(() => ({}))) as T;
  const withMember = (fn: (v: { u: FakeUser; s: Social }, request: Request, params: Params) => Response | Promise<Response>) =>
    async ({ request, params }: { request: Request; params: Params }) => {
      const v = member(request);
      if (v instanceof Response) return v;
      const out = await fn(v, request, params);
      save();
      return out;
    };
  const has = (u: FakeUser, f: NonNullable<S["Gate"]["features"]>[number]) => features(u)?.includes(f) ?? false;

  return [
    // ── Gate, overview, me (SOC-01 to SOC-03) ─────────────────────────────
    http.get(url("/v1/social/gate"), ({ request }) => {
      const u = authed(request);
      if (!u) return unauthorized();
      const st = gateState(u);
      const out: S["Gate"] = { state: st, features: features(u), first_visit: st === "ok" && state(u).firstVisit };
      return HttpResponse.json(out);
    }),
    http.get(url("/v1/social/overview"), withMember((v) => {
      const g: S["Gate"] = { state: "ok", features: features(v.u), first_visit: v.s.firstVisit };
      const out: S["Overview"] = {
        gate: g,
        me: { streak: computeState(v.u, now()).streak?.current ?? 0, xp_total: myXp(v.u), week_xp: myXp(v.u) },
        league: has(v.u, "league") ? league(v) : null,
        friends_today: friendIds(v).map((id) => friendRow(id, v)).sort((a, b) => Number(b.studied_today) - Number(a.studied_today) || b.streak - a.streak),
        duos: Object.keys(v.s.duos).map((id) => duoOut(id, v)).filter((d): d is S["DuoOut"] => d !== null && d.status === "active"),
        squads: Object.keys(v.s.squads).map((id) => squadOut(id, v)).filter((x): x is S["SquadOut"] => x !== null),
        inbox_unread: v.s.inbox.filter((i) => i.unread).length,
      };
      return HttpResponse.json(out);
    })),
    http.get(url("/v1/social/me"), withMember((v) => HttpResponse.json(meOut(v)))),
    http.post(url("/v1/social/me/first-visit"), withMember((v) => {
      v.s.firstVisit = false;
      return HttpResponse.json(meOut(v));
    })),
    http.get(url("/v1/social/handles/:handle"), withMember((v, _r, params: Params) => {
      const h = String(params.handle);
      const valid = /^[A-Za-z0-9_]{3,20}$/.test(h);
      const taken = PEOPLE.some((p) => p.handle === h.toLowerCase());
      const out: S["HandleCheck"] = { handle: h, available: valid && !taken, reason: !valid ? "invalid" : taken ? "taken" : "ok" };
      return HttpResponse.json(out);
    })),
    http.put(url("/v1/social/me/handle"), withMember(async (v, request) => {
      if (!adult(v.u)) return problem(403, "not_allowed");
      const { handle } = await json<S["HandleIn"]>(request);
      if (!/^[A-Za-z0-9_]{3,20}$/.test(handle ?? "")) return problem(422, "validation_error");
      if (PEOPLE.some((p) => p.handle === handle.toLowerCase())) return problem(409, "handle_taken");
      v.s.handle = handle;
      return HttpResponse.json(meOut(v));
    })),
    http.put(url("/v1/social/me/privacy"), withMember(async (v, request) => {
      const b = await json<S["PrivacyIn"]>(request);
      if (b.discoverable === true && !adult(v.u)) return problem(403, "not_allowed");
      if (typeof b.discoverable === "boolean") v.s.discoverable = b.discoverable;
      if (typeof b.presence_visible === "boolean") v.s.presence = b.presence_visible;
      if (typeof b.board_school === "boolean") v.s.boardSchool = b.board_school;
      if (typeof b.board_city === "boolean") v.s.boardCity = b.board_city;
      return HttpResponse.json(meOut(v));
    })),

    // ── Friends (SOC-04, SOC-06, SOC-07) ──────────────────────────────────
    http.get(url("/v1/friends"), withMember((v) => HttpResponse.json(friendIds(v).map((id) => friendRow(id, v)) satisfies S["FriendRow"][]))),
    http.get(url("/v1/friends/search"), withMember((v, request) => {
      const h = new URL(request.url).searchParams.get("handle")?.toLowerCase() ?? "";
      const p = PEOPLE.find((x) => x.handle === h);
      if (!p || v.s.blocked.includes(p.id)) return problem(404, "not_found");
      return HttpResponse.json(person(p.id, v) satisfies S["Person"]);
    })),
    http.get(url("/v1/friends/invite"), withMember((v) => {
      const code = `fx${v.u.id.replace(/-/g, "").slice(0, 8)}`;
      return HttpResponse.json({ code, path: `/invite/${code}` } satisfies S["Invite"]);
    })),
    http.get(url("/v1/friends/invite/:code"), withMember((v, _r, params: Params) => {
      const code = String(params.code).toLowerCase();
      if (code === `fx${v.u.id.replace(/-/g, "").slice(0, 8)}`) return HttpResponse.json({ state: "self", inviter: null } satisfies S["InvitePreview"]);
      const p = PEOPLE.find((x) => x.code === code);
      if (!p || v.s.blocked.includes(p.id)) return HttpResponse.json({ state: "invalid", inviter: null } satisfies S["InvitePreview"]);
      return HttpResponse.json({ state: p.id in v.s.friends ? "already_friends" : "ok", inviter: person(p.id, v) } satisfies S["InvitePreview"]);
    })),
    http.post(url("/v1/friends/invite/:code/accept"), withMember((v, _r, params: Params) => {
      const p = PEOPLE.find((x) => x.code === String(params.code).toLowerCase());
      if (!p) return problem(404, "not_found");
      if (p.id in v.s.friends) return problem(409, "already_friends");
      v.s.friends[p.id] = iso(now());
      return HttpResponse.json(friendRow(p.id, v) satisfies S["FriendRow"]);
    })),
    http.post(url("/v1/friends/requests"), withMember(async (v, request) => {
      const { user_id } = await json<S["FriendRequestIn"]>(request);
      if (!fx(user_id)) return problem(404, "not_found");
      if (user_id in v.s.friends) return problem(409, "already_friends");
      if (!adult(v.u)) return problem(403, "invite_only");
      if (!v.s.outgoing.includes(user_id)) v.s.outgoing.push(user_id);
      return HttpResponse.json({ user_id, status: "pending" } satisfies S["RequestOut"]);
    })),
    http.post(url("/v1/friends/requests/:id/accept"), withMember((v, _r, params: Params) => {
      const id = String(params.id);
      if (!v.s.incoming.includes(id)) return problem(404, "not_found");
      v.s.incoming = v.s.incoming.filter((x) => x !== id);
      v.s.inbox = v.s.inbox.filter((i) => !(i.kind === "friend_request" && i.sender === id));
      v.s.friends[id] = iso(now());
      return HttpResponse.json({ user_id: id, status: "accepted" } satisfies S["RequestOut"]);
    })),
    http.post(url("/v1/friends/requests/:id/decline"), withMember((v, _r, params: Params) => {
      const id = String(params.id);
      v.s.incoming = v.s.incoming.filter((x) => x !== id);
      v.s.inbox = v.s.inbox.filter((i) => !(i.kind === "friend_request" && i.sender === id));
      return none();
    })),
    http.delete(url("/v1/friends/:id"), withMember((v, _r, params: Params) => {
      removeFriend(v, String(params.id));
      return none();
    })),
    http.get(url("/v1/social/people/:id"), withMember((v, _r, params: Params) => {
      const id = String(params.id);
      const p = fx(id);
      if (!p) return problem(404, "not_found");
      return HttpResponse.json({ person: person(id, v), tier: p.tier, streak: p.streak, is_friend: id in v.s.friends, request_pending: v.s.outgoing.includes(id) } satisfies S["MiniProfile"]);
    })),
    http.get(url("/v1/social/inbox"), withMember((v) => {
      const items: S["InboxItem"][] = v.s.inbox.filter((i) => !v.s.blocked.includes(i.sender)).map((i) => ({ kind: i.kind, id: i.id, sender: person(i.sender, v), preset_id: i.preset, created_at: i.at, unread: i.unread }));
      return HttpResponse.json({ items, unread: items.filter((i) => i.unread).length } satisfies S["Inbox"]);
    })),
    http.post(url("/v1/social/inbox/seen"), withMember((v) => {
      for (const i of v.s.inbox) i.unread = false;
      return none();
    })),
    http.post(url("/v1/social/nudges"), withMember(async (v, request) => {
      const b = await json<S["NudgeIn"]>(request);
      if (!(b.to_user_id in v.s.friends)) return problem(403, "not_friends");
      if (!/^(message_[1-6]|nudge_[1-3])$/.test(b.preset_id ?? "")) return problem(422, "unknown_preset");
      const k = `${b.to_user_id}:${day()}`;
      if ((v.s.sent[k] ?? 0) >= 3) return problem(429, "preset_limit_reached");
      v.s.sent[k] = (v.s.sent[k] ?? 0) + 1;
      return HttpResponse.json({ sent: true, queued_push: false } satisfies S["Sent"]);
    })),
    http.get(url("/v1/social/feed"), withMember((v) => {
      const raw: S["FeedItem"][] = [
        { id: "00000000-0000-4000-8000-0000000003f1", person: person(FX_FRIEND_1, v), kind: "streak_milestone", ref: `10:${day()}`, created_at: iso(now() - 2 * 3_600_000), reactions: { clap: 2, star: 0, strong: 1, smile: 0 }, mine: null },
        { id: "00000000-0000-4000-8000-0000000003f2", person: person(FX_FRIEND_2, v), kind: "league_promoted", ref: `week:${day()}:tier:3`, created_at: iso(now() - 26 * 3_600_000), reactions: { clap: 0, star: 1, strong: 0, smile: 0 }, mine: null },
      ];
      const items = raw
        .filter((i) => i.person.user_id && i.person.user_id in v.s.friends)
        .map((i) => {
          const mine = v.s.reactions[i.id] ?? null;
          return { ...i, mine, reactions: mine ? { ...i.reactions, [mine]: (i.reactions[mine] ?? 0) + 1 } : i.reactions } satisfies S["FeedItem"];
        });
      return HttpResponse.json(items);
    })),
    http.post(url("/v1/social/reactions"), withMember(async (v, request) => {
      const b = await json<S["ReactionIn"]>(request);
      v.s.reactions[b.item_id] = b.reaction;
      return none();
    })),
    http.delete(url("/v1/social/reactions/:id"), withMember((v, _r, params: Params) => {
      delete v.s.reactions[String(params.id)];
      return none();
    })),
    http.post(url("/v1/social/reports"), withMember(async (v, request) => {
      const b = await json<S["ReportIn"]>(request);
      if (b.note && !adult(v.u)) return problem(422, "invalid_report");
      if (b.target_kind === "person" && !b.user_id) return problem(422, "invalid_report");
      return HttpResponse.json({ id: rid(), status: "open" } satisfies S["ReportOut"], { status: 201 });
    })),
    http.get(url("/v1/social/blocks"), withMember((v) => HttpResponse.json(v.s.blocked.map((id) => {
      const p = fx(id);
      return { user_id: id, name: { kind: "display_name", text: p?.name ?? null }, avatar: p ? { species: p.species, outfit_ids: [] } : null, is_self: false, can_add_friend: false } satisfies S["Person"];
    })))),
    http.post(url("/v1/social/blocks"), withMember(async (v, request) => {
      const { user_id } = await json<S["BlockIn"]>(request);
      if (!v.s.blocked.includes(user_id)) v.s.blocked.push(user_id);
      removeFriend(v, user_id);
      v.s.incoming = v.s.incoming.filter((x) => x !== user_id);
      return none();
    })),
    http.delete(url("/v1/social/blocks/:id"), withMember((v, _r, params: Params) => {
      v.s.blocked = v.s.blocked.filter((x) => x !== String(params.id));
      return none();
    })),

    // ── Duos (SOC-11, SOC-12, SOC-25) ─────────────────────────────────────
    http.get(url("/v1/duos"), withMember((v) => HttpResponse.json(Object.keys(v.s.duos).map((id) => duoOut(id, v)).filter((d): d is S["DuoOut"] => d !== null && d.status !== "ended")))),
    http.post(url("/v1/duos"), withMember(async (v, request) => {
      if (!has(v.u, "duo")) return problem(403, "social_not_available");
      const { friend_ids } = await json<S["DuoInvite"]>(request);
      const used = Object.values(v.s.duos).filter((d) => d.status !== "ended").length;
      const invited: S["DuoOut"][] = [];
      const failed: Record<string, string>[] = [];
      for (const f of friend_ids ?? []) {
        if (!(f in v.s.friends)) failed.push({ user_id: f, code: "not_friends" });
        else if (used + invited.length >= 5) failed.push({ user_id: f, code: "duo_cap_reached" });
        else {
          const id = rid();
          v.s.duos[id] = { partner: f, status: "invited", byMe: true, streak: 0, best: 0, meToday: false, partnerToday: false, started: null };
          const out = duoOut(id, v);
          if (out) invited.push(out);
        }
      }
      return HttpResponse.json({ invited, failed, used: used + invited.length, max: 5 } satisfies S["DuoInviteResult"]);
    })),
    http.post(url("/v1/duos/:id/accept"), withMember((v, _r, params: Params) => {
      const d = v.s.duos[String(params.id)];
      if (!d || d.status !== "invited" || d.byMe) return problem(409, "duo_not_invited");
      Object.assign(d, { status: "active", streak: 0, best: 3, meToday: true, partnerToday: false, started: iso(now()) });
      v.s.inbox = v.s.inbox.filter((i) => i.id !== String(params.id));
      return HttpResponse.json(duoOut(String(params.id), v) as S["DuoOut"]);
    })),
    http.post(url("/v1/duos/:id/decline"), withMember((v, _r, params: Params) => {
      const d = v.s.duos[String(params.id)];
      if (d) d.status = "ended";
      v.s.inbox = v.s.inbox.filter((i) => i.id !== String(params.id));
      return none();
    })),
    http.delete(url("/v1/duos/:id"), withMember((v, _r, params: Params) => {
      const d = v.s.duos[String(params.id)];
      if (d) d.status = "ended";
      return none();
    })),
    http.post(url("/v1/duos/:id/nudge"), withMember(async (v, request, params: Params) => {
      const d = v.s.duos[String(params.id)];
      const b = await json<S["DuoNudgeIn"]>(request);
      if (!d || d.status !== "active") return problem(404, "not_found");
      if (d.partnerToday) return problem(409, "partner_counted_today");
      if (!/^nudge_[1-3]$/.test(b.preset_id ?? "")) return problem(422, "unknown_preset");
      const k = `duo:${params.id}:${day()}`;
      if ((v.s.sent[k] ?? 0) >= 1) return problem(429, "preset_limit_reached");
      v.s.sent[k] = 1;
      return HttpResponse.json({ sent: true, queued_push: false } satisfies S["Sent"]);
    })),

    // ── Squads (SOC-13, SOC-14) ───────────────────────────────────────────
    http.get(url("/v1/squads"), withMember((v) => HttpResponse.json(Object.keys(v.s.squads).map((id) => squadOut(id, v)).filter((x): x is S["SquadOut"] => x !== null)))),
    http.post(url("/v1/squads"), withMember(async (v, request) => {
      if (!has(v.u, "squad")) return problem(403, "social_not_available");
      const b = await json<S["SquadCreate"]>(request);
      if (Object.keys(v.s.squads).length >= 3) return problem(409, "squad_limit_reached");
      if (v.s.squads[b.squad_id]) return HttpResponse.json(squadOut(b.squad_id, v) as S["SquadOut"], { status: 201 });
      v.s.squads[b.squad_id] = { name: "Fixture squad", crest: b.crest_id ?? null, exam: b.exam ?? null, code: rid().slice(0, 8), members: [], role: "owner" };
      return HttpResponse.json(squadOut(b.squad_id, v) as S["SquadOut"], { status: 201 });
    })),
    http.get(url("/v1/squads/join/:code"), withMember((v, _r, params: Params) => {
      if (String(params.code).toLowerCase() !== SQUAD_CODE) return problem(404, "not_found");
      const already = Object.values(v.s.squads).some((s) => s.code === SQUAD_CODE);
      return HttpResponse.json({ id: "00000000-0000-4000-8000-0000000004a1", name: "Fixture study squad", crest_id: "squad-crest-marigold", member_count: 3, max_members: 20, already_member: already } satisfies S["SquadPreview"]);
    })),
    http.post(url("/v1/squads/join/:code"), withMember(async (v, request, params: Params) => {
      const { via } = await json<S["SquadJoin"]>(request);
      if (String(params.code).toLowerCase() !== SQUAD_CODE) return problem(404, "not_found");
      if (via === "code" && !adult(v.u)) return problem(403, "invite_only");
      const id = "00000000-0000-4000-8000-0000000004a1";
      v.s.squads[id] ??= { name: "Fixture study squad", crest: "squad-crest-marigold", exam: FIXTURE_PROFILE, code: SQUAD_CODE, members: [FX_FRIEND_1, FX_ADULT], role: "member" };
      return HttpResponse.json(squadOut(id, v) as S["SquadOut"]);
    })),
    http.get(url("/v1/squads/:id"), withMember((v, _r, params: Params) => {
      const out = squadOut(String(params.id), v);
      return out ? HttpResponse.json(out) : problem(404, "not_found");
    })),
    http.delete(url("/v1/squads/:id/members/:userId"), withMember((v, _r, params: Params) => {
      const sq = v.s.squads[String(params.id)];
      if (!sq) return problem(404, "not_found");
      if (String(params.userId) === v.u.id) delete v.s.squads[String(params.id)];
      else sq.members = sq.members.filter((m) => m !== String(params.userId));
      return none();
    })),
    http.post(url("/v1/squads/:id/code"), withMember((v, _r, params: Params) => {
      const sq = v.s.squads[String(params.id)];
      if (!sq) return problem(404, "not_found");
      sq.code = rid().slice(0, 8);
      return HttpResponse.json(squadOut(String(params.id), v) as S["SquadOut"]);
    })),
    http.post(url("/v1/squads/:id/cheer"), withMember((v, _r, params: Params) => (v.s.squads[String(params.id)] ? HttpResponse.json({ sent: true, queued_push: false } satisfies S["Sent"]) : problem(404, "not_found")))),

    // ── Leagues and boards (SOC-08 to SOC-10) ─────────────────────────────
    http.get(url("/v1/leagues/current"), withMember((v) => (has(v.u, "league") ? HttpResponse.json(league(v)) : problem(403, "social_not_available")))),
    http.get(url("/v1/leagues/result"), withMember((v) => {
      const out: S["LeagueResult"] = { week_start: new Date(weekStart().getTime() - 7 * DAY).toISOString().slice(0, 10), result: "promoted", tier_before: 2, tier_now: 3, tier_name: tierName(3), rank: 4, xp: 820, first_view: !v.s.resultSeen };
      v.s.resultSeen = true;
      return HttpResponse.json(out);
    })),
    http.post(url("/v1/leagues/join"), withMember((v) => {
      v.s.joined = true;
      v.s.optOut = false;
      return HttpResponse.json(league(v));
    })),
    http.put(url("/v1/leagues/opt-out"), withMember(async (v, request) => {
      const { on } = await json<S["OptOutIn"]>(request);
      v.s.optOut = on;
      return HttpResponse.json(league(v));
    })),
    http.get(url("/v1/leaderboards"), withMember((v, request) => {
      const q = new URL(request.url).searchParams;
      const scope = (q.get("scope") ?? "friends") as S["Leaderboard"]["scope"];
      const period = (q.get("period") ?? "week") as S["Leaderboard"]["period"];
      if (scope === "school" || scope === "city") return HttpResponse.json({ scope, period, rows: [], me: null, available: false, reason: scope === "school" ? "school_not_set" : "city_not_set" } satisfies S["Leaderboard"]);
      const squadId = q.get("squad_id");
      const ids = scope === "friends" ? friendIds(v) : scope === "squad" ? (squadId ? (v.s.squads[squadId]?.members ?? []) : []) : PEOPLE.slice(0, 20).map((p) => p.id);
      if (scope === "squad" && !squadId) return HttpResponse.json({ scope, period, rows: [], me: null, available: false, reason: "not_in_a_squad" } satisfies S["Leaderboard"]);
      const all = [...ids.map((id) => ({ id, xp: (fx(id)?.xp ?? 0) * (period === "all_time" ? 9 : 1) })), { id: v.u.id, xp: myXp(v.u) * (period === "all_time" ? 9 : 1) }].sort((a, b) => b.xp - a.xp);
      const rows: S["BoardRow"][] = all.map((r, i) => ({ rank: i + 1, person: r.id === v.u.id ? self(v) : person(r.id, v), xp: r.xp }));
      return HttpResponse.json({ scope, period, rows, me: rows.find((r) => r.person.is_self) ?? null, available: true, reason: null } satisfies S["Leaderboard"]);
    })),

    // ── Duels (SOC-15 to SOC-19) ──────────────────────────────────────────
    http.get(url("/v1/duels"), withMember((v) => HttpResponse.json(Object.values(v.s.duels).map((d) => listItem(d, v))))),
    http.post(url("/v1/duels"), withMember(async (v, request) => {
      const b = await json<S["DuelCreate"]>(request);
      if (!b.solo && !b.opponent_id) return problem(422, "invalid_duel");
      if (b.opponent_id && !(b.opponent_id in v.s.friends)) return problem(403, "not_friends");
      const d = await newDuel(b.opponent_id ?? null, b.solo ? "solo" : "friend", b.solo ? "live" : "pending");
      if (!d) return problem(409, "duel_unavailable", { reason: "not_enough_questions" });
      v.s.duels[d.id] = d;
      return HttpResponse.json(duelOut(d, v), { status: 201 });
    })),
    http.post(url("/v1/duels/random"), withMember((v) => {
      if (!has(v.u, "random_duel")) return problem(403, "social_not_available");
      v.s.queue = { since: now(), polls: 0 };
      return HttpResponse.json({ state: "waiting", enqueued_at: iso(now()), timed_out: false, duel: null, paused_until: null } satisfies S["QueueState"]);
    })),
    http.get(url("/v1/duels/random"), withMember(async (v) => {
      const q = v.s.queue;
      if (!q) return HttpResponse.json({ state: "idle", timed_out: false, duel: null, paused_until: null } satisfies S["QueueState"]);
      q.polls += 1;
      // Dev switch `smriti.fake-api.social = no_match`: nobody is free, the queue keeps waiting.
      if (mode() === "no_match") return HttpResponse.json({ state: "waiting", enqueued_at: iso(q.since), timed_out: now() - q.since > 10_000, duel: null, paused_until: null } satisfies S["QueueState"]);
      if (q.polls < 2) return HttpResponse.json({ state: "waiting", enqueued_at: iso(q.since), timed_out: false, duel: null, paused_until: null } satisfies S["QueueState"]);
      const d = await newDuel(PEOPLE[8]?.id ?? FX_ADULT, "random", "live");
      v.s.queue = null;
      if (!d) return problem(409, "duel_unavailable", { reason: "not_enough_questions" });
      v.s.duels[d.id] = d;
      return HttpResponse.json({ state: "matched", enqueued_at: iso(q.since), timed_out: false, duel: duelOut(d, v), paused_until: null } satisfies S["QueueState"]);
    })),
    http.delete(url("/v1/duels/random"), withMember((v) => {
      v.s.queue = null;
      return none();
    })),
    http.get(url("/v1/duels/code/:code"), withMember((v, _r, params: Params) => {
      const d = Object.values(v.s.duels).find((x) => x.code === String(params.code));
      return d ? HttpResponse.json(duelOut(d, v)) : problem(404, "duel_not_found");
    })),
    http.get(url("/v1/duels/:id"), withMember((v, _r, params: Params) => {
      const d = v.s.duels[String(params.id)];
      return d ? HttpResponse.json(duelOut(d, v)) : problem(404, "duel_not_found");
    })),
    http.post(url("/v1/duels/:id/accept"), withMember((v, _r, params: Params) => {
      const d = v.s.duels[String(params.id)];
      if (!d || d.status !== "pending") return problem(409, "duel_not_pending");
      d.status = "live";
      d.startAt = now() + 3000;
      return HttpResponse.json(duelOut(d, v));
    })),
    http.post(url("/v1/duels/:id/decline"), withMember((v, _r, params: Params) => {
      const d = v.s.duels[String(params.id)];
      if (d) d.status = "declined";
      return none();
    })),
    http.post(url("/v1/duels/:id/async"), withMember((v, _r, params: Params) => {
      const d = v.s.duels[String(params.id)];
      if (!d || d.status !== "pending") return problem(409, "duel_not_pending");
      d.mode = "async";
      return HttpResponse.json(duelOut(d, v));
    })),
    http.post(url("/v1/duels/:id/answers"), withMember(async (v, request, params: Params) => {
      const key = request.headers.get("Idempotency-Key");
      if (!key) return problem(422, "idempotency_key_required");
      const d = v.s.duels[String(params.id)];
      if (!d) return problem(404, "duel_not_found");
      advance(d);
      const b = await json<S["DuelAnswerIn"]>(request);
      const q = d.qs[d.cur];
      if (d.status !== "live" || !q) return problem(409, "duel_not_live");
      if (q.id !== b.question_id) return problem(409, "question_closed");
      const prior = d.mine[d.cur];
      const option = b.option_ids?.[0] ?? null;
      const correct = prior?.correct ?? (option !== null && q.key.includes(option));
      const points = prior?.points ?? (correct ? 10 + Math.max(0, Math.round((d.opensAt + QUESTION_SECONDS * 1000 - now()) / 1000)) : 0);
      if (!prior) {
        d.mine[d.cur] = { option, correct, points };
        event(d, "answered", { index: d.cur, by: "me" });
      }
      const out: S["DuelAnswerOut"] = { index: d.cur, correct, points, key: { option_ids: q.key }, duel: duelOut(d, v) };
      return HttpResponse.json(out);
    })),
    http.post(url("/v1/duels/:id/leave"), withMember((v, _r, params: Params) => {
      const d = v.s.duels[String(params.id)];
      if (!d) return problem(404, "duel_not_found");
      d.leftByMe = true;
      d.status = "abandoned";
      event(d, "left", { by: "me" });
      return HttpResponse.json(duelOut(d, v));
    })),
    http.post(url("/v1/duels/:id/rematch"), withMember(() => problem(409, "rematch_unavailable"))),
    http.get(url("/v1/duels/:id/events"), withMember((v, request, params: Params) => {
      const d = v.s.duels[String(params.id)];
      if (!d) return problem(404, "duel_not_found");
      advance(d);
      const after = Number(new URL(request.url).searchParams.get("after") ?? 0);
      return HttpResponse.json({ events: d.events.filter((e) => e.id > after), last_event_id: d.events.length } satisfies S["DuelEvents"]);
    })),
    // SSE: the events since `after`, then `done` (the client reconnects with the last id).
    http.get(url("/v1/duels/:id/stream"), withMember((v, request, params: Params) => {
      const d = v.s.duels[String(params.id)];
      if (!d) return problem(404, "duel_not_found");
      advance(d);
      const after = Number(new URL(request.url).searchParams.get("after") ?? 0);
      const body = d.events.filter((e) => e.id > after).map((e) => `id: ${e.id}\nevent: ${e.kind}\ndata: ${JSON.stringify(e)}\n\n`).join("") + "event: done\ndata: {}\n\n";
      return new HttpResponse(body, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" } });
    })),

    // ── Shared decks (SOC-21) ─────────────────────────────────────────────
    http.get(url("/v1/shared-decks"), withMember((v, request) => {
      const scope = new URL(request.url).searchParams.get("scope") ?? "friends";
      if (scope === "exam") return problem(404, "listing_off");
      return HttpResponse.json(DECKS.map(({ cards: _c, ...row }) => ({ ...row, helpful: row.helpful + (v.s.helpful.includes(row.code) ? 1 : 0), i_found_helpful: v.s.helpful.includes(row.code) })) satisfies S["SharedDeckRow"][]);
    })),
    http.get(url("/v1/shared-decks/:code"), withMember((v, _r, params: Params) => {
      const d = DECKS.find((x) => x.code === String(params.code));
      if (!d) return problem(404, "not_found");
      const { cards, ...row } = d;
      return HttpResponse.json({ ...row, helpful: row.helpful + (v.s.helpful.includes(row.code) ? 1 : 0), i_found_helpful: v.s.helpful.includes(row.code), sample_cards: cards, can_copy: !v.s.copied.includes(row.code), is_mine: false } satisfies S["SharedDeckPreview"]);
    })),
    http.post(url("/v1/shared-decks/:code/copy"), withMember((v, _r, params: Params) => {
      const d = DECKS.find((x) => x.code === String(params.code));
      if (!d) return problem(404, "not_found");
      if (!v.s.copied.includes(d.code)) v.s.copied.push(d.code);
      return HttpResponse.json({ deck_id: rid(), title: d.title, cards: d.cards.map((c) => ({ id: rid(), ...c })) } satisfies S["DeckCopy"], { status: 201 });
    })),
    http.put(url("/v1/shared-decks/:code/helpful"), withMember(async (v, request, params: Params) => {
      const d = DECKS.find((x) => x.code === String(params.code));
      if (!d) return problem(404, "not_found");
      const { on } = await json<S["HelpfulIn"]>(request);
      v.s.helpful = on ? [...new Set([...v.s.helpful, d.code])] : v.s.helpful.filter((c) => c !== d.code);
      const { cards: _c, ...row } = d;
      return HttpResponse.json({ ...row, helpful: row.helpful + (on ? 1 : 0), i_found_helpful: on } satisfies S["SharedDeckRow"]);
    })),

    // MEM-11 share from SOC-21: adults' decks are shared at once in the fake (no moderation).
    http.post(url("/v1/decks/:id/share"), withMember(async (v, request, params: Params) => {
      const { title } = await json<S["DeckShareIn"]>(request);
      if (!title) return problem(422, "validation_error");
      if (!has(v.u, "share_deck")) return problem(403, "guardian_consent_required", { scope: "community" });
      const id = String(params.id);
      const code = ((v.s.shares ??= {})[id] ??= `fx${id.replace(/-/g, "").slice(0, 6)}`);
      return HttpResponse.json({ deck_id: id, share_code: code, share_status: "shared", path: `/deck/${code}` } satisfies S["DeckShare"]);
    })),
    http.delete(url("/v1/decks/:id/share"), withMember((v, _r, params: Params) => {
      delete (v.s.shares ??= {})[String(params.id)];
      return HttpResponse.json({ deck_id: String(params.id), share_code: null, share_status: "stopped", path: null } satisfies S["DeckShare"]);
    })),

    // ── Link a teen (SET-18, AUTH-27) ─────────────────────────────────────
    http.post(url("/v1/guardian/link-requests"), async ({ request }) => {
      const g = authed(request);
      if (!g) return unauthorized();
      if (g.isAnonymous) return problem(401, "login_required", { reason: "parent_mode" });
      const key = request.headers.get("Idempotency-Key");
      if (!key) return problem(422, "idempotency_key_required");
      const done = store.keys[`link:${g.id}:${key}`];
      if (done) return HttpResponse.json(done, { status: 201 });
      const b = await json<S["LinkRequestCreate"]>(request);
      const b18 = band(g);
      if (b18 !== null && b18 !== "18p") return problem(403, "guardian_is_minor");
      if (b.teen_email && b.teen_code) return problem(422, "one_target");
      if (b.teen_email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(b.teen_email)) return problem(422, "validation_error");
      if (!Array.isArray(b.scopes) || b.scopes.length === 0) return problem(422, "validation_error");
      if (store.links.filter((l) => l.guardian === g.id && l.created > now() - DAY).length >= 5) return problem(429, "rate_limited");
      const users = Object.values(ctx.users());
      const teen = b.teen_email ? (users.find((u) => u.email === b.teen_email?.toLowerCase() && !u.deletedAt)?.id ?? null) : null;
      const code = Array.from({ length: 8 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[Math.floor(Math.random() * 31)]).join("");
      const scopes = (["account", ...b.scopes] as S["LinkRequestCreated"]["scopes"]).filter((x, i, a) => a.indexOf(x) === i);
      const r: LinkReq = { id: rid(), guardian: g.id, teen, email: b.teen_email?.toLowerCase() ?? null, code, scopes, status: "pending", created: now(), expires: now() + 72 * 3_600_000, consentId: null };
      store.links.push(r);
      const out: S["LinkRequestCreated"] = { id: r.id, code, link: `${globalThis.location?.origin ?? "http://localhost"}/guardian/link/${code}`, scopes, expires_at: iso(r.expires) };
      store.keys[`link:${g.id}:${key}`] = out;
      save();
      return HttpResponse.json(out, { status: 201 });
    }),
    http.get(url("/v1/guardian/link-requests"), ({ request }) => {
      const g = authed(request);
      if (!g) return unauthorized();
      if (g.isAnonymous) return problem(401, "login_required", { reason: "parent_mode" });
      for (const l of store.links) if (l.status === "pending" && l.expires <= now()) l.status = "expired";
      const mine = store.links.filter((l) => l.guardian === g.id).sort((a, b) => b.created - a.created);
      return HttpResponse.json(mine.map((l): S["GuardianLinkRequestOut"] => ({ id: l.id, status: l.status, scopes: l.scopes, learner_first_name: l.status === "accepted" ? ((l.teen && ctx.users()[l.teen]?.name?.split(" ")[0]) ?? null) : null, consent_request_id: l.consentId, created_at: iso(l.created), expires_at: iso(l.expires) })));
    }),
    http.delete(url("/v1/guardian/link-requests/:id"), ({ request, params }) => {
      const g = authed(request);
      if (!g) return unauthorized();
      const l = store.links.find((x) => x.id === String(params.id) && x.guardian === g.id && x.status === "pending");
      if (!l) return problem(404, "not_found");
      l.status = "cancelled";
      save();
      return none();
    }),
    http.get(url("/v1/me/link-requests"), ({ request }) => {
      const u = authed(request);
      if (!u) return unauthorized();
      const mine = store.links.filter((l) => l.status === "pending" && l.expires > now() && (l.teen === u.id || (l.email !== null && l.email === u.email)));
      return HttpResponse.json(mine.map((l): S["TeenLinkRequestOut"] => ({ id: l.id, status: l.status, parent_first_name: ctx.users()[l.guardian]?.name?.split(" ")[0] ?? null, scopes: l.scopes, expires_at: iso(l.expires) })));
    }),
    http.post(url("/v1/me/link-requests/claim"), async ({ request }) => {
      const u = authed(request);
      if (!u) return unauthorized();
      if (band(u) === "18p") return problem(409, "consent_not_needed");
      const { code } = await json<S["LinkClaim"]>(request);
      const l = store.links.find((x) => x.code === code?.toUpperCase());
      if (!l) return problem(404, "not_found");
      if (l.status !== "pending") return problem(409, "link_request_answered");
      if (l.expires <= now()) return problem(410, "link_request_expired");
      l.teen = u.id;
      save();
      return HttpResponse.json({ id: l.id, status: l.status, parent_first_name: ctx.users()[l.guardian]?.name?.split(" ")[0] ?? null, scopes: l.scopes, expires_at: iso(l.expires) } satisfies S["TeenLinkRequestOut"]);
    }),
    http.post(url("/v1/me/link-requests/:id/:decision"), ({ request, params }) => {
      const u = authed(request);
      if (!u) return unauthorized();
      const l = store.links.find((x) => x.id === String(params.id) && (x.teen === u.id || x.email === u.email));
      if (!l) return problem(404, "not_found");
      if (l.status !== "pending") return problem(409, "link_request_answered");
      const accept = params.decision === "accept";
      l.status = accept ? "accepted" : "declined";
      l.teen = u.id;
      l.consentId = accept ? rid() : null;
      save();
      return HttpResponse.json({ id: l.id, status: accept ? "accepted" : "declined", consent_request_id: l.consentId } satisfies S["LinkDecision"]);
    }),
  ];
}

/** An English and a Hindi copy of the same question as one body with `{ en, hi }` text. */
function bilingual(en: unknown, hi: unknown): unknown {
  if (typeof en === "string" && typeof hi === "string") return en === hi ? en : { en, hi };
  if (Array.isArray(en)) return en.map((x, i) => bilingual(x, Array.isArray(hi) ? hi[i] : x));
  if (en && typeof en === "object") return Object.fromEntries(Object.entries(en).map(([k, x]) => [k, bilingual(x, (hi as Record<string, unknown> | null)?.[k] ?? x)]));
  return en;
}
