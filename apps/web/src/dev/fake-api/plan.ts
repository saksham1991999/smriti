/**
 * FAKE API, today's plan (dev and e2e builds only): `GET /v1/plan/today` and
 * `POST /v1/plan/today/changes` in the wire shape of docs/contracts/plan.md. Items come from the
 * published fixture manifests and the user's events by the contract's rules (simplified); no study
 * content is written here, and names are the fixture's own labelled text. One plan per user and
 * local day, kept in its own localStorage key (`smriti.fake-api.plan.v1`), so a time change and a
 * swap survive a reload.
 *
 * Dev and e2e switch: `localStorage["smriti.fake-api.plan"]` = `empty` (`items: []`, so the app
 * shows its device plan), `u10` (403 `plan_not_for_age`), `fail` (503), or `extra` (adds today's
 * challenge and an exam countdown, so every row type shows).
 */
import { http, HttpResponse, type RequestHandler } from "msw";
import {
  localDate,
  type PlanChangeWire,
  type ServerPlanAlternativeWire,
  type ServerPlanItemFieldsWire,
  type ServerPlanItemWire,
  type ServerPlanWire,
  type SyncEventPayloads,
} from "@smriti/app-core";
import { createFlags } from "@smriti/config";
import type { Manifest } from "@smriti/content-schema";
import { FIXTURE_EXAMS, FIXTURE_PROFILE } from "./fixtures";
import { computeState, type FakeUser } from "./state";

export interface PlanContext {
  url: (path: string) => string;
  authed: (request: Request) => FakeUser | null;
  unauthorized: () => Response;
  now: () => number;
  loadContent: (path: string) => Promise<unknown>;
}

type Slot = "review" | "topic" | "drill" | "mock" | "daily_challenge";
const SLOTS: Slot[] = ["review", "topic", "drill", "mock", "daily_challenge"];
const slotOf = (kind: string): Slot => (kind === "learn" || kind === "revise" ? "topic" : (kind as Slot));

/** A candidate for a slot: the item fields plus its alternative id (`<kind>:<key>`). */
type Candidate = ServerPlanItemFieldsWire & { key: string };
type StoredItem = Omit<ServerPlanItemWire, "alternatives">;

interface PlanRow {
  day: string;
  /** The time set today; null means the daily goal. */
  minutes: number | null;
  items: StoredItem[];
  done: string[];
  generatedAt: string;
  /** Idempotency-Key → the first answer. */
  answers: Record<string, ServerPlanWire>;
}

const STORE_KEY = "smriti.fake-api.plan.v1";
const memory: Record<string, PlanRow> = {};

function loadRow(userId: string): PlanRow | null {
  try {
    const raw = globalThis.localStorage?.getItem(STORE_KEY);
    if (raw) return (JSON.parse(raw) as Record<string, PlanRow>)[userId] ?? null;
  } catch {
    /* fall back to memory */
  }
  return memory[userId] ?? null;
}

function saveRow(userId: string, row: PlanRow) {
  memory[userId] = row;
  try {
    const raw = globalThis.localStorage?.getItem(STORE_KEY);
    const all = raw ? (JSON.parse(raw) as Record<string, PlanRow>) : {};
    all[userId] = row;
    globalThis.localStorage?.setItem(STORE_KEY, JSON.stringify(all));
  } catch {
    /* storage blocked: memory only */
  }
}

function mode(): "empty" | "u10" | "fail" | "extra" | null {
  try {
    const v = globalThis.localStorage?.getItem("smriti.fake-api.plan");
    return v === "empty" || v === "u10" || v === "fail" || v === "extra" ? v : null;
  } catch {
    return null;
  }
}

const problem = (status: number, code: string, title: string, extra: Record<string, unknown> = {}) =>
  HttpResponse.json(
    { type: code, title, status, code, trace_id: null, ...extra },
    { status, headers: { "Content-Type": "application/problem+json" } },
  );

const DRILL_QUESTIONS = 5;
const SECONDS_PER_CARD = 10;
const SWAP_MAX = 3;

/** The id an item takes in its slot (contract "Item ids, kinds and routes"). */
function itemId(c: ServerPlanItemFieldsWire): string {
  if (c.kind === "learn" || c.kind === "revise") return `${c.kind}:${c.ref?.topic_id ?? ""}`;
  if (c.kind === "mock") return `mock:${c.ref?.mock_id ?? ""}`;
  return c.kind;
}

/** The alternative key an item would have (`drill:<concept_id>` for a drill). */
const keyOf = (i: ServerPlanItemFieldsWire): string => (i.kind === "drill" ? `drill:${i.ref?.concept_ids?.[0] ?? ""}` : itemId(i));

const fields = (c: Candidate): ServerPlanItemFieldsWire => {
  const { key: _key, ...rest } = c;
  return rest;
};

/** The primary exam; the fixture exam when onboarding sent none (as the fake's /v1/sync/state does). */
const examOf = (u: FakeUser, now: number) => computeState(u, now).profile?.exam_profile_ids[0] ?? FIXTURE_PROFILE;

export function createPlanHandlers(ctx: PlanContext): RequestHandler[] {
  const flags = createFlags();
  const timeOptions = flags.get("plan.time_options");

  async function manifests(profile: string): Promise<Record<"en" | "hi", Manifest | null>> {
    const one = async (locale: "en" | "hi") => {
      try {
        return (await ctx.loadContent(`manifests/${profile}.${locale}.json`)) as Manifest;
      } catch {
        return null;
      }
    };
    const [en, hi] = await Promise.all([one("en"), one("hi")]);
    return { en, hi };
  }

  /** The candidates for each slot, in rank order, from the manifests and the user's events. */
  async function candidates(u: FakeUser, now: number, today: string, tz: string): Promise<Record<Slot, Candidate[]>> {
    const out: Record<Slot, Candidate[]> = { review: [], topic: [], drill: [], mock: [], daily_challenge: [] };
    const st = computeState(u, now);
    const m = await manifests(examOf(u, now));
    const en = m.en;
    if (!en) return out;
    const status = new Map((computeState(u, now, en).topic_progress ?? []).map((r) => [r.topic_id, r.status]));
    const subjectOf = new Map<string, { id: string; name: { en: string; hi: string } }>();
    const order: string[] = [];
    for (const s of [...en.subjects].sort((a, b) => a.sort - b.sort)) {
      const hiName = m.hi?.subjects.find((x) => x.id === s.id)?.name ?? s.name;
      for (const ch of [...s.chapters].sort((a, b) => a.sort - b.sort))
        for (const id of [...ch.topics].sort((a, b) => (en.topics[a]?.sort ?? 0) - (en.topics[b]?.sort ?? 0))) {
          order.push(id);
          subjectOf.set(id, { id: s.id, name: { en: s.name, hi: hiName } });
        }
    }
    const nameOf = (id: string) => ({ en: en.topics[id]?.name ?? id, hi: m.hi?.topics[id]?.name ?? en.topics[id]?.name ?? id });
    const base = (id: string) => ({ subject_id: subjectOf.get(id)?.id ?? null, subject_name: subjectOf.get(id)?.name ?? null, questions: null, needs_internet: false });

    // Rule 1: reviews due today (the server's FSRS mirror), capped like the daily queue.
    const ratedToday = u.events.filter((e) => e.type === "review_rated" && localDate(e.occurred_at, tz) === today).length;
    const due = (st.srs?.cards ?? []).filter((c) => c.state !== 0 && localDate(c.due, tz) <= today).length;
    const cards = Math.max(0, Math.min(due, flags.get("memory.daily_review_cap") - ratedToday));
    if (cards > 0)
      out.review.push({ key: "review", kind: "review", minutes: Math.max(1, Math.ceil((cards * SECONDS_PER_CARD) / 60)), ref: { cards }, route: "MEM-03", subject_id: null, subject_name: null, name: null, questions: null, needs_internet: false });

    // Rule 2: the exam path, unlearned topics first (Deep Dive, else Quick Revision); all learned: revise.
    const lesson = (id: string, kind: "learn" | "revise"): Candidate | null => {
      const b = en.topics[id]?.bundles[kind === "learn" ? "deep_dive" : "quick_revision"];
      if (!b) return null;
      return { key: `${kind}:${id}`, kind, minutes: Math.max(1, Math.round((b.card_count * 20) / 60)), ref: { topic_id: id, mode: kind === "learn" ? "deep_dive" : "quick_revision" }, route: kind === "learn" ? "LES-01" : "LRN-07", name: nameOf(id), ...base(id) };
    };
    const open = order.filter((id) => status.get(id) !== "learned");
    for (const id of open.length ? open : order) {
      const c = open.length ? (lesson(id, "learn") ?? lesson(id, "revise")) : lesson(id, "revise");
      if (c) out.topic.push(c);
    }

    // Rule 3: "fading" concepts stand in for weak spots: concepts of started topics with practice questions.
    for (const id of order) {
      if (!status.has(id) || !en.topics[id]?.bundles.practice) continue;
      for (const concept of Object.keys(en.topics[id]?.depth ?? {}))
        out.drill.push({ key: `drill:${concept}`, kind: "drill", minutes: Math.ceil((DRILL_QUESTIONS * 60) / 60), ref: { concept_ids: [concept] }, route: "PRC-03", name: nameOf(id), ...base(id), questions: DRILL_QUESTIONS });
    }

    // Rule 5: today's challenge, only with the `extra` switch (the fake has no challenge screen).
    if (mode() === "extra")
      out.daily_challenge.push({ key: "daily_challenge", kind: "daily_challenge", minutes: 1, ref: {}, route: "PRC-11", subject_id: null, subject_name: null, name: null, questions: null, needs_internet: true });
    return out;
  }

  /** Fits the slots like `buildLocalPlan`; kept items stay in their slots and count toward the time. */
  function fit(c: Record<Slot, Candidate[]>, minutes: number, kept: Map<Slot, StoredItem>, examSoon: boolean): StoredItem[] {
    const slots: Partial<Record<Slot, StoredItem>> = {};
    let used = 0;
    for (const [s, item] of kept) {
      slots[s] = item;
      used += item.minutes;
    }
    const inPlan = new Set([...kept.values()].map((i) => i.id));
    const first = (s: Slot) => c[s].find((x) => !inPlan.has(itemId(x)));
    const add = (s: Slot, ok: (m: number) => boolean) => {
      const x = first(s);
      if (slots[s] || !x || !ok(x.minutes)) return;
      slots[s] = { id: itemId(x), ...fields(x) };
      used += x.minutes;
    };
    add("review", () => true);
    const topic = () => add("topic", () => used < minutes || Object.keys(slots).length === 0);
    const drill = () => add("drill", (m) => used + m <= minutes);
    if (examSoon) {
      drill();
      topic();
    } else {
      topic();
      drill();
    }
    add("mock", (m) => used + m <= minutes);
    add("daily_challenge", () => true);
    return SLOTS.flatMap((s) => (slots[s] ? [slots[s]] : []));
  }

  /** Done ids from today's events (contract "Done tracking"); they only grow. */
  function doneIds(u: FakeUser, row: PlanRow, today: string, tz: string, reviewLeft: number): string[] {
    const todays = u.events.filter((e) => localDate(e.occurred_at, tz) === today);
    const done = new Set(row.done);
    for (const item of row.items) {
      const topic = item.ref?.topic_id;
      if ((item.kind === "learn" || item.kind === "revise") && todays.some((e) => (e.type === "lesson_completed" && (e.payload as SyncEventPayloads["lesson_completed"]).mode !== "quick_check" && (e.payload as SyncEventPayloads["lesson_completed"]).topic_id === topic) || (e.type === "activity_completed" && (e.payload as SyncEventPayloads["activity_completed"]).topic_id === topic)))
        done.add(item.id);
      if (item.kind === "review") {
        const rated = todays.filter((e) => e.type === "review_rated").length;
        if (rated >= (item.ref?.cards ?? 0) || (rated > 0 && reviewLeft === 0)) done.add(item.id);
      }
      if (item.kind === "drill" && todays.some((e) => e.type === "practice_session_completed" && (e.payload as SyncEventPayloads["practice_session_completed"]).answered > 0)) done.add(item.id);
      if (item.kind === "daily_challenge" && todays.some((e) => e.type === "daily_challenge_completed")) done.add(item.id);
    }
    return [...done];
  }

  /** Today's plan for the user: builds or rebuilds the row when needed, then the wire answer. */
  async function today(u: FakeUser, change?: { minutes?: number; swap?: { item: StoredItem; to: Candidate } }): Promise<ServerPlanWire> {
    const now = ctx.now();
    const st = computeState(u, now);
    const tz = st.profile?.timezone ?? "Asia/Kolkata";
    const day = localDate(now, tz);
    const goal = st.profile?.daily_goal_minutes ?? 10;
    const c = await candidates(u, now, day, tz);
    const profile = examOf(u, now);
    const examRow = profile ? FIXTURE_EXAMS.flatMap((e) => e.profiles).find((p) => p.id === profile) : undefined;
    // Fixture countdown only with the `extra` switch (the fixture exam has no date).
    const daysLeft = mode() === "extra" ? 152 : null;
    const examSoon = daysLeft !== null && daysLeft <= 60;

    let row = loadRow(u.id);
    if (!row || row.day !== day) row = { day, minutes: null, items: [], done: [], generatedAt: new Date(now).toISOString(), answers: {} };
    if (row.items.length === 0 || change?.minutes !== undefined) {
      if (change?.minutes !== undefined) row.minutes = change.minutes;
      const kept = new Map(row.items.filter((i) => i.swapped || row?.done.includes(i.id)).map((i) => [slotOf(i.kind), i]));
      row.items = fit(c, row.minutes ?? goal, kept, examSoon);
      row.generatedAt = new Date(now).toISOString();
    }
    if (change?.swap) {
      const { item, to } = change.swap;
      row.items = row.items.map((i) => (i.id === item.id ? { id: itemId(to), ...fields(to), swapped: true } : i));
    }
    row.done = doneIds(u, row, day, tz, c.review[0]?.ref?.cards ?? 0);
    saveRow(u.id, row);

    const current = row;
    const inPlan = new Set(current.items.map(keyOf));
    const items: ServerPlanItemWire[] = current.items.map(({ swapped, ...i }) => {
      const s = slotOf(i.kind);
      const alternatives: ServerPlanAlternativeWire[] =
        current.done.includes(i.id) || s === "review" || s === "daily_challenge"
          ? []
          : c[s].filter((x) => !inPlan.has(x.key)).slice(0, SWAP_MAX).map((x) => ({ alternative_id: x.key, ...fields(x) }));
      return { ...i, swapped: swapped === true, alternatives };
    });
    return {
      day,
      source: "server",
      goal_minutes: goal,
      minutes: current.minutes ?? goal,
      total_minutes: current.items.reduce((n, i) => n + i.minutes, 0),
      generated_at: current.generatedAt,
      exam: profile && examRow ? { exam_profile_id: profile, exam_name: { en: examRow.name.en ?? profile, hi: examRow.name.hi ?? profile }, days_left: daysLeft } : null,
      items: mode() === "empty" ? [] : items,
      done_ids: current.done,
      time_options: timeOptions,
      rest_day: false,
      comeback_active: false,
    };
  }

  const gate = (u: FakeUser): Response | null => {
    if (mode() === "fail") return problem(503, "unavailable", "Try again later");
    if (mode() === "u10" || computeState(u, ctx.now()).profile?.age_band === "u10") return problem(403, "plan_not_for_age", "Today's plan is not shown to little learners");
    return null;
  };

  return [
    http.get(ctx.url("/v1/plan/today"), async ({ request }) => {
      const u = ctx.authed(request);
      if (!u) return ctx.unauthorized();
      const no = gate(u);
      if (no) return no;
      return HttpResponse.json(await today(u), { headers: { "Cache-Control": "no-store" } });
    }),
    http.post(ctx.url("/v1/plan/today/changes"), async ({ request }) => {
      const u = ctx.authed(request);
      if (!u) return ctx.unauthorized();
      const no = gate(u);
      if (no) return no;
      const key = request.headers.get("Idempotency-Key");
      const replay = key ? loadRow(u.id)?.answers[key] : undefined;
      if (replay) return HttpResponse.json(replay);
      const body = (await request.json().catch(() => null)) as PlanChangeWire | null;
      // A change made on another day's plan changes nothing (contract `plan_day_mismatch`).
      const st = computeState(u, ctx.now());
      const day = localDate(ctx.now(), st.profile?.timezone ?? "Asia/Kolkata");
      if (body?.day && body.day !== day) return problem(409, "plan_day_mismatch", "This change is for another day", { day });
      let answer: ServerPlanWire;
      if (body?.kind === "time" && typeof body.minutes === "number") {
        if (!timeOptions.includes(body.minutes)) return problem(422, "invalid_minutes", "Pick one of the time options", { time_options: timeOptions });
        answer = await today(u, { minutes: body.minutes });
      } else if (body?.kind === "swap" && typeof body.item_id === "string" && typeof body.alternative_id === "string") {
        const plan = await today(u);
        const item = plan.items.find((i) => i.id === body.item_id);
        if (!item) {
          // A retried swap: the alternative already holds the slot.
          if (plan.items.some((i) => keyOf(i) === body.alternative_id)) answer = plan;
          else return problem(404, "unknown_item", "This item is not in today's plan");
        } else {
          if (plan.done_ids?.includes(item.id)) return problem(409, "item_done", "This item is already done");
          const alt = item.alternatives?.find((a) => a.alternative_id === body.alternative_id);
          if (!alt) return problem(422, "unknown_alternative", "This swap is not offered for the item");
          const { alternative_id, ...rest } = alt;
          const { alternatives: _a, ...stored } = item;
          answer = await today(u, { swap: { item: stored, to: { key: alternative_id, ...rest } } });
        }
      } else {
        return problem(422, "validation_error", "Request body is not valid", { errors: [{ loc: ["body"], type: "value_error" }] });
      }
      if (key) {
        const row = loadRow(u.id);
        if (row) saveRow(u.id, { ...row, answers: { ...row.answers, [key]: answer } });
      }
      return HttpResponse.json(answer);
    }),
  ];
}
