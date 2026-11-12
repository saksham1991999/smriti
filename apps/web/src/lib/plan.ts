/**
 * Today's plan on the web (HOME-02, HOME-03): hooks around the app-core plan store (built once in
 * boot/services.ts), the device facts for the offline plan, names for local items, where each item
 * opens, and the HOME-03 "Later" preview. The logic itself is app-core's (`home/plan.ts`).
 */
import { useEffect, useSyncExternalStore } from "react";
import type { useNavigate } from "@tanstack/react-router";
import { buildDailyQueue, buildLocalPlan, localDate, planSlot, todayActivity, type LocalPlanInput, type Plan, type PlanItem, type PlanStore } from "@smriti/app-core";
import { useStoreSelector } from "@smriti/app-core/react";
import type { Manifest } from "@smriti/content-schema";
import type { Locale } from "@smriti/i18n";
import { useServices } from "../boot/context";
import type { Services } from "../boot/services";
import { timeZone } from "../platform/web";
import type { CatalogSubject } from "./content";
import pending from "../i18n-pending/plan.json";

// ── Device facts for the offline plan ────────────────────────────────────────

/** What Home knows from the device (reviews due, the next topic, the goal); the day is added on use. */
export type PlanFacts = Omit<LocalPlanInput, "day">;

let facts: PlanFacts | null = null;
let missed = false;
const waiting = new Set<() => void>();

/**
 * Home's model calls this whenever its facts change, so an offline plan uses fresh ones. True when
 * an earlier load gave up waiting for facts, so the caller should load the plan again.
 */
export function publishPlanFacts(next: PlanFacts): boolean {
  facts = next;
  for (const wake of [...waiting]) wake();
  const reload = missed;
  missed = false;
  return reload;
}

/**
 * The plan store's `localInput`: the latest facts, waiting briefly for the first ones (a deep link
 * to /plan can load the plan before Home's model is ready). Null when none arrive in time.
 */
export function localPlanInput(waitMs = 3000): Promise<LocalPlanInput | null> {
  const withDay = () => (facts ? { ...facts, day: localDate(Date.now(), timeZone()) } : null);
  if (facts) return Promise.resolve(withDay());
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      waiting.delete(done);
      if (!facts) missed = true;
      resolve(withDay());
    };
    const timer = setTimeout(done, waitMs);
    waiting.add(done);
  });
}

/** Done ids the plan screens last showed, so a check pops only for an item finished since then. */
let seenDone: ReadonlySet<string> | null = null;
export const seenDoneIds = {
  get: () => seenDone,
  set: (ids: ReadonlySet<string>) => void (seenDone = ids),
};

/**
 * Sign-out, or another account on this browser: forgets the plan, its done ids, queued offline
 * changes, the device facts and the shown checks, so nothing of the last person shows (ids such as
 * `review` are the same for everyone).
 */
export async function resetPlan(s: Pick<Services, "planStore">): Promise<void> {
  facts = null;
  missed = false;
  seenDone = null;
  loaded = null;
  await s.planStore.getState().reset();
}

/**
 * MEM-04 (contract "Done tracking", as mobile's `markReviewDone`): the plan's review item is done
 * when today's queue is empty or today's ratings reach its card count. A capped session is not enough.
 */
export async function markReviewDone(store: PlanStore, left: { queue: number; ratedToday: number }): Promise<void> {
  const st = store.getState();
  const item = st.plan?.items.find((i) => i.kind === "review");
  if (!item || st.doneIds.has(item.id)) return;
  if (left.queue === 0 || left.ratedToday >= (item.ref.cards ?? 0)) await st.markDoneLocal(item.id);
}

/** `markReviewDone` with today's queue and ratings read from this device (as Home's review queue). */
export async function markReviewDoneOnDevice(s: Pick<Services, "planStore" | "storage" | "srs" | "flags">): Promise<void> {
  const tz = timeZone();
  const [cards, rows] = await Promise.all([s.storage.srs_cards.all(), s.storage.outbox.all()]);
  const ratedToday = todayActivity(undefined, rows, localDate(Date.now(), tz), tz).reviews;
  const queue = buildDailyQueue({
    cards,
    now: Date.now(),
    timeZone: tz,
    scheduler: s.srs,
    reviewedToday: ratedToday,
    newIntroducedToday: 0,
    config: { newCardsPerDay: s.flags.get("memory.new_cards_per_day"), dailyReviewCap: s.flags.get("memory.daily_review_cap") },
  });
  await markReviewDone(s.planStore, { queue: queue.cards.length, ratedToday });
}

/** A tab left open past midnight shows today's plan: checks the day when the page is shown again. */
export function watchPlanDay(store: PlanStore, doc: Document = document): () => void {
  const check = () => {
    if (doc.visibilityState === "visible") void store.getState().refreshIfDayChanged();
  };
  doc.addEventListener("visibilitychange", check);
  doc.defaultView?.addEventListener("focus", check);
  return () => {
    doc.removeEventListener("visibilitychange", check);
    doc.defaultView?.removeEventListener("focus", check);
  };
}

// ── Hooks ────────────────────────────────────────────────────────────────────

/** Today's plan and done ids from the store (no loading here; see `useLoadPlan`). */
export function usePlan(): { plan: Plan | null; doneIds: ReadonlySet<string> } {
  const s = useServices();
  const plan = useStoreSelector(s.planStore, (x) => x.plan);
  const doneIds = useStoreSelector(s.planStore, (x) => x.doneIds);
  return { plan, doneIds };
}

// One load for every screen that asks at once (Home's plan card and its preview, StrictMode's
// second effect): the same in-flight load, and no new one within a minute while online stays the same.
let inflight: Promise<unknown> | null = null;
let loaded: { at: number; online: boolean } | null = null;
const PLAN_FRESH_MS = 60_000;

export function loadPlanOnce(store: PlanStore, online: boolean): Promise<unknown> {
  if (inflight) return inflight;
  if (loaded && loaded.online === online && Date.now() - loaded.at < PLAN_FRESH_MS) return Promise.resolve(store.getState().plan);
  inflight = store
    .getState()
    .load()
    .finally(() => {
      inflight = null;
      loaded = { at: Date.now(), online };
    });
  return inflight;
}

/** Cache first, then the server; again when the network comes back. */
export function useLoadPlan(online: boolean): void {
  const s = useServices();
  useEffect(() => {
    void loadPlanOnce(s.planStore, online);
  }, [s, online]);
}

const WIDE = "(min-width: 600px)";
const subscribeWide = (cb: () => void) => {
  const m = window.matchMedia?.(WIDE);
  m?.addEventListener("change", cb);
  return () => m?.removeEventListener("change", cb);
};

/** Tablet and desktop web (DESIGN.md §4 breakpoint 600): inline plan on Home, HOME-02 as a right panel. */
export function useWide(): boolean {
  return useSyncExternalStore(subscribeWide, () => window.matchMedia?.(WIDE).matches ?? false, () => false);
}

// ── Names and subjects for rows ──────────────────────────────────────────────

/** The topic that teaches a concept, from the manifest's `depth` map (concept names are not in it). */
export function topicOfConcept(manifest: Manifest | undefined, conceptId: string): string | null {
  for (const [id, t] of Object.entries(manifest?.topics ?? {})) if (t && conceptId in t.depth) return id;
  return null;
}

/** The topic an item is about: its own, or the topic of its first concept (drill). */
export function topicOfItem(item: Pick<PlanItem, "ref">, manifest: Manifest | undefined): string | null {
  if (item.ref.topicId) return item.ref.topicId;
  for (const c of item.ref.conceptIds ?? []) {
    const t = topicOfConcept(manifest, c);
    if (t) return t;
  }
  return null;
}

export interface PlanLookup {
  /** For `planItemCopy`: names of items the server did not name (local plans). */
  nameOf: (item: PlanItem) => string | null;
  /** The subject name for the meta line and its colour family for the icon tint. */
  subjectOf: (item: PlanItem) => { id: string | null; name: string; family: string } | null;
}

export function planLookup(subjects: CatalogSubject[], manifest: Manifest | undefined, locale: Locale): PlanLookup {
  const topics = new Map<string, { name: string; subject: CatalogSubject }>();
  for (const subject of subjects) for (const ch of subject.chapters) for (const t of ch.topics) topics.set(t.id, { name: t.name, subject });
  const info = (item: PlanItem) => {
    const id = topicOfItem(item, manifest);
    return id ? topics.get(id) : undefined;
  };
  return {
    // ponytail: a local drill is named after its concept's topic; the manifest has no concept names.
    nameOf: (item) => (item.kind === "mock" ? null : (info(item)?.name ?? null)),
    subjectOf: (item) => {
      const fromCatalog = subjects.find((s) => s.id === item.subjectId) ?? info(item)?.subject;
      const name = item.subjectName?.[locale] ?? fromCatalog?.name;
      return name ? { id: fromCatalog?.id ?? item.subjectId ?? null, name, family: fromCatalog?.family ?? "physics" } : null;
    },
  };
}

// ── Where an item opens (web routes for the item `route`) ────────────────────

export type PlanTarget =
  | { to: "/lesson/$topicId"; topicId: string; mode: "deep_dive" | "quick_revision" }
  | { to: "/practice/drill/$topicId"; topicId: string }
  | { to: "/practice/mock/$mockId"; mockId: string }
  | { to: "/review" | "/practice/challenge" | "/practice" | "/practice/mocks" | "/learn" };

export function planTarget(item: PlanItem, manifest: Manifest | undefined): PlanTarget {
  switch (item.route) {
    case "MEM-02":
    case "MEM-03":
      // The web review screen picks the comeback chunk itself (MEM-02) when one is active.
      return { to: "/review" };
    case "LES-01":
    case "LRN-07":
      return item.ref.topicId
        ? { to: "/lesson/$topicId", topicId: item.ref.topicId, mode: item.route === "LRN-07" || item.ref.mode === "quick_revision" ? "quick_revision" : "deep_dive" }
        : { to: "/learn" };
    case "PRC-03": {
      // ponytail: the web drill starts per topic; a concept drill opens its topic's drill.
      const topicId = topicOfItem(item, manifest);
      return topicId ? { to: "/practice/drill/$topicId", topicId } : { to: "/practice" };
    }
    case "MOCK-02":
      return item.ref.mockId ? { to: "/practice/mock/$mockId", mockId: item.ref.mockId } : { to: "/practice/mocks" };
    case "PRC-11":
      return { to: "/practice/challenge" };
  }
}

export function openTarget(navigate: ReturnType<typeof useNavigate>, t: PlanTarget): void {
  if (t.to === "/lesson/$topicId") void navigate({ to: t.to, params: { topicId: t.topicId }, search: { mode: t.mode } });
  else if (t.to === "/practice/drill/$topicId") void navigate({ to: t.to, params: { topicId: t.topicId } });
  else if (t.to === "/practice/mock/$mockId") void navigate({ to: t.to, params: { mockId: t.mockId } });
  else void navigate({ to: t.to });
}

/** Drill, mock and challenge items need the network on web (drills run on the server). */
export function needsInternet(item: PlanItem, online: boolean): boolean {
  // ponytail: lessons are assumed on the device; the lesson player shows its own offline state.
  return !online && (item.needsInternet === true || item.kind === "drill" || item.kind === "mock" || item.kind === "daily_challenge");
}

// ── HOME-03 preview ──────────────────────────────────────────────────────────

/**
 * Ids of items that drop out at `minutes` (HOME-03 "Later"), by app-core's fitting rule over the
 * current items. Done and swapped items always stay, like the server's rebuild.
 */
export function laterIds(plan: Plan, minutes: number, doneIds: ReadonlySet<string>): Set<string> {
  const of = (kind: PlanItem["kind"]) => plan.items.find((i) => i.kind === kind);
  const review = of("review");
  const topic = of("learn") ?? of("revise");
  const drill = of("drill");
  const mock = of("mock");
  const cards = review?.ref.cards ?? 0;
  const fitted = buildLocalPlan({
    day: plan.day,
    goalMinutes: plan.goalMinutes,
    minutes,
    reviewsDue: review ? Math.max(1, cards) : 0,
    comebackActive: false,
    // Chosen so the review keeps its own minutes: ceil(cards × spc / 60) = review.minutes.
    secondsPerCard: review ? (review.minutes * 60 - 1) / Math.max(1, cards) : 0,
    newTopic: topic?.ref.topicId ? { topicId: topic.ref.topicId, minutes: topic.minutes, mode: topic.kind === "revise" ? "quick_revision" : "deep_dive" } : null,
    drill: drill ? { conceptIds: drill.ref.conceptIds ?? [], minutes: drill.minutes } : null,
    mock: mock?.ref.mockId ? { mockId: mock.ref.mockId, minutes: mock.minutes } : null,
    dailyChallengeOpen: Boolean(of("daily_challenge")),
    examDaysLeft: plan.exam?.daysLeft ?? null,
  });
  const kept = new Set(fitted.items.map((i) => planSlot(i.kind)));
  return new Set(plan.items.filter((i) => !kept.has(planSlot(i.kind)) && !doneIds.has(i.id) && !i.swapped).map((i) => i.id));
}

// ── Strings not yet in the catalogues (src/i18n-pending/plan.json) ───────────

type PendingKey = keyof (typeof pending)["en"];

/** A pending string; `{n}` filled, with the `one`/`other` form picked by the locale's plural rule. */
export function pendingText(locale: Locale, key: PendingKey, n?: number): string {
  const v: string | { one: string; other: string } = pending[locale][key];
  const s = typeof v === "string" ? v : v[new Intl.PluralRules(locale).select(n ?? 0) === "one" ? "one" : "other"];
  return s.replace("{n}", String(n ?? ""));
}
