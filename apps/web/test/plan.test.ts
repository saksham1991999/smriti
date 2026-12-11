/**
 * Today's plan on the web: the item-to-route mapping, the HOME-03 "Later" preview, the device
 * facts hand-off, and the app-core plan store against the fake API (wire shape, time change,
 * swap, idempotent replay, the little-learner 403 and the empty plan).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InMemoryStorage, createPlanStore, markReviewDone, planHttpApi, type Plan, type PlanItem, type PlanStore } from "@smriti/app-core";
import type { Services } from "../src/boot/services";
import { connectGoogle } from "../src/lib/auth";
import type { Manifest } from "@smriti/content-schema";
import { createFakeApi } from "../src/dev/fake-api";
import { sessionScope } from "../src/lib/practice";
import { laterIds, localPlanInput, openTarget, pendingText, planTarget, publishPlanFacts, resetPlan, seenDoneIds, topicOfConcept, watchPlanDay, type PlanFacts } from "../src/lib/plan";

const manifest = { topics: { "t.a": { depth: { "c.1": 1, "c.2": 2 } }, "t.b": { depth: { "c.3": 1 } } } } as unknown as Manifest;
const item = (over: Partial<PlanItem>): PlanItem => ({ id: "x", kind: "learn", minutes: 4, ref: {}, route: "LES-01", ...over });

describe("planTarget", () => {
  it("maps each item route to a web route", () => {
    expect(planTarget(item({ kind: "review", route: "MEM-03", ref: { cards: 3 } }), manifest)).toEqual({ to: "/review" });
    expect(planTarget(item({ kind: "review", route: "MEM-02", ref: { cards: 3 } }), manifest)).toEqual({ to: "/review" });
    expect(planTarget(item({ ref: { topicId: "t.a", mode: "deep_dive" } }), manifest)).toEqual({ to: "/lesson/$topicId", topicId: "t.a", mode: "deep_dive" });
    expect(planTarget(item({ kind: "revise", route: "LRN-07", ref: { topicId: "t.b", mode: "quick_revision" } }), manifest)).toEqual({ to: "/lesson/$topicId", topicId: "t.b", mode: "quick_revision" });
    expect(planTarget(item({ kind: "drill", route: "PRC-03", ref: { conceptIds: ["c.3"] } }), manifest)).toEqual({ to: "/practice/drill/$topicId", topicId: "t.b", concepts: "c.3" });
    expect(planTarget(item({ kind: "drill", route: "PRC-03", ref: { conceptIds: ["unknown"] } }), manifest)).toEqual({ to: "/practice" });
    expect(planTarget(item({ kind: "mock", route: "MOCK-02", ref: { mockId: "m1" } }), manifest)).toEqual({ to: "/practice/mock/$mockId", mockId: "m1" });
    expect(planTarget(item({ kind: "daily_challenge", route: "PRC-11" }), manifest)).toEqual({ to: "/practice/challenge" });
  });

  it("opens a planned drill with its concept scope and question count", () => {
    const navigate = vi.fn();
    openTarget(navigate as never, planTarget(item({ kind: "drill", route: "PRC-03", ref: { conceptIds: ["c.1", "c.2"] }, questions: 5 }), manifest));
    expect(navigate).toHaveBeenCalledWith({ to: "/practice/drill/$topicId", params: { topicId: "t.a" }, search: { concepts: "c.1,c.2", count: 5 } });
    expect(sessionScope({ topicId: "t.a", conceptIds: ["c.1", "c.2"] })).toEqual({ concepts: ["c.1", "c.2"], source: "concepts" });
  });

  it("finds the topic that teaches a concept", () => {
    expect(topicOfConcept(manifest, "c.2")).toBe("t.a");
    expect(topicOfConcept(undefined, "c.2")).toBeNull();
  });
});

describe("laterIds (HOME-03 preview)", () => {
  const plan: Plan = {
    day: "2026-11-01",
    goalMinutes: 10,
    minutes: 10,
    totalMinutes: 14,
    source: "server",
    items: [
      item({ id: "review", kind: "review", route: "MEM-03", minutes: 3, ref: { cards: 17 } }),
      item({ id: "learn:t.a", minutes: 4, ref: { topicId: "t.a", mode: "deep_dive" } }),
      item({ id: "drill", kind: "drill", route: "PRC-03", minutes: 3, ref: { conceptIds: ["c.3"] } }),
      item({ id: "daily_challenge", kind: "daily_challenge", route: "PRC-11", minutes: 1 }),
    ],
  };

  it("drops what no longer fits, keeps the review and the challenge", () => {
    expect([...laterIds(plan, 10, new Set())]).toEqual([]);
    expect([...laterIds(plan, 5, new Set())]).toEqual(["drill"]);
  });

  it("never drops a done or swapped item, and counts its minutes as the server does", () => {
    // Review 3 + kept drill 3 already fill 5 min, so the topic goes to Later.
    expect([...laterIds(plan, 5, new Set(["drill"]))]).toEqual(["learn:t.a"]);
    expect([...laterIds({ ...plan, items: plan.items.map((i) => (i.id === "drill" ? { ...i, swapped: true } : i)) }, 5, new Set())]).toEqual(["learn:t.a"]);
  });
});

it("fills pending strings with the locale's plural form", () => {
  expect(pendingText("en", "HOME-03.options_a11y", 1)).toBe("1 option");
  expect(pendingText("en", "HOME-03.options_a11y", 3)).toBe("3 options");
  expect(pendingText("hi", "HOME-03.minutes_a11y", 10)).toBe("10 मिनट");
  expect(pendingText("hi", "HOME-03.later")).toBe("बाद में");
});

it("hands Home's facts to the offline plan, and asks for a reload after a missed wait", async () => {
  expect(await localPlanInput(10)).toBeNull();
  const facts: PlanFacts = { goalMinutes: 10, reviewsDue: 0, comebackActive: false, secondsPerCard: 10, newTopic: null, drill: null, mock: null, dailyChallengeOpen: false, examDaysLeft: null };
  const waiting = localPlanInput(1000);
  expect(publishPlanFacts(facts)).toBe(true);
  expect((await waiting)?.goalMinutes).toBe(10);
  expect(publishPlanFacts(facts)).toBe(false);
});

// ── The store against the fake API ──────────────────────────────────────────

const CONTENT = join(__dirname, "..", "..", "..", "tools", "content-publish", "out");
const BASE = "http://fake.test";

async function setup() {
  const api = createFakeApi({ baseUrl: BASE, contentBaseUrl: "/c", loadContent: async (p) => JSON.parse(readFileSync(join(CONTENT, p), "utf8")) as unknown });
  const call = async (path: string, init: RequestInit = {}) => {
    const res = await api.intercept(new Request(`${BASE}${path}`, init));
    if (!res) throw new Error(`no fake route ${path}`);
    return res;
  };
  const guest = (await (await call("/v1/dev/auth/anonymous", { method: "POST" })).json()) as { access_token: string };
  const auth = { Authorization: `Bearer ${guest.access_token}`, "Content-Type": "application/json" };
  const event = { event_id: crypto.randomUUID(), type: "onboarding_answer", occurred_at: new Date().toISOString(), tz: "Asia/Kolkata", payload: { step: "goal", value: ["fx-exam-2027"] } };
  await call("/v1/sync/events", { method: "POST", headers: auth, body: JSON.stringify({ events: [event] }) });
  let n = 0;
  const store = createPlanStore({
    api: planHttpApi({ fetch: async (url, init) => call(url.slice(BASE.length), init as RequestInit), baseUrl: BASE, tokens: { getAccessToken: async () => guest.access_token } }),
    storage: new InMemoryStorage(),
    today: () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10),
    clock: () => Date.now(),
    isOnline: () => true,
    newId: () => `key-${++n}`,
    localInput: async () => ({ day: "2026-11-01", goalMinutes: 10, reviewsDue: 0, comebackActive: false, secondsPerCard: 10, newTopic: { topicId: "fx.chapter-a.topic-a", minutes: 4, mode: "deep_dive" }, drill: null, mock: null, dailyChallengeOpen: false }),
  });
  return { store, call, auth };
}

describe("plan store on the fake API", () => {
  afterEach(() => localStorage.clear());

  it("loads the server plan in the contract's shape, changes the time and swaps", async () => {
    const { store, call, auth } = await setup();
    const plan = await store.getState().load();
    expect(plan?.source).toBe("server");
    expect(plan?.items.map((i) => i.id)).toEqual(["learn:fx.chapter-a.topic-a"]);
    expect(plan?.items[0]?.name?.hi).toBe("फ़िक्स्चर टॉपिक A");
    expect(plan?.items[0]?.alternatives?.map((a) => a.alternativeId)).toEqual(["learn:fx.chapter-a.topic-b", "learn:fx.chapter-a.topic-c", "learn:fx.chapter-a.topic-d"]);
    expect(plan?.timeOptions).toEqual([5, 10, 20, 30]);

    expect((await store.getState().changeTime(20))?.minutes).toBe(20);
    const swapped = await store.getState().swap("learn:fx.chapter-a.topic-a", "learn:fx.chapter-a.topic-c");
    expect(swapped?.items[0]?.id).toBe("learn:fx.chapter-a.topic-c");

    // Persisted on the server: a fresh GET has both changes; a swap after a time change keeps its slot.
    const again = (await (await call("/v1/plan/today", { headers: auth })).json()) as { minutes: number; items: { id: string }[] };
    expect(again.minutes).toBe(20);
    expect(again.items[0]?.id).toBe("learn:fx.chapter-a.topic-c");
    expect((await store.getState().changeTime(5))?.items[0]?.id).toBe("learn:fx.chapter-a.topic-c");

    // Errors and replay follow the contract.
    const post = (body: object, key?: string) => call("/v1/plan/today/changes", { method: "POST", headers: { ...auth, ...(key ? { "Idempotency-Key": key } : {}) }, body: JSON.stringify(body) });
    expect((await post({ kind: "time", minutes: 7 })).status).toBe(422);
    expect((await post({ kind: "swap", item_id: "learn:nope", alternative_id: "learn:x" })).status).toBe(404);
    expect((await post({ kind: "swap", item_id: "learn:fx.chapter-a.topic-c", alternative_id: "learn:x" })).status).toBe(422);
    const first = await (await post({ kind: "time", minutes: 10 }, "same")).json();
    await post({ kind: "time", minutes: 30 });
    expect(await (await post({ kind: "time", minutes: 10 }, "same")).json()).toEqual(first);
  });

  it("falls back to the device plan for an empty server plan and for a little learner", async () => {
    localStorage.setItem("smriti.fake-api.plan", "empty");
    const { store } = await setup();
    expect((await store.getState().load())?.source).toBe("local");
    localStorage.setItem("smriti.fake-api.plan", "u10");
    const { store: little, call, auth } = await setup();
    expect((await call("/v1/plan/today", { headers: auth })).status).toBe(403);
    expect((await little.getState().load())?.source).toBe("local");
  });
});

// ── Fix round: reset, review done, day change, fake wire ────────────────────

const fakeStore = (state: Record<string, unknown>) => ({ getState: () => state }) as unknown as PlanStore;
const FACTS: PlanFacts = { goalMinutes: 10, reviewsDue: 0, comebackActive: false, secondsPerCard: 10, newTopic: null, drill: null, mock: null, dailyChallengeOpen: false, examDaysLeft: null };

it("forgets the last person's plan on reset and when another account signs in", async () => {
  const reset = vi.fn(async () => undefined);
  publishPlanFacts(FACTS);
  seenDoneIds.set(new Set(["review"]));
  await resetPlan({ planStore: fakeStore({ reset }) });
  expect(reset).toHaveBeenCalledTimes(1);
  expect(await localPlanInput(5)).toBeNull();
  expect(seenDoneIds.get()).toBeNull();

  const s = {
    auth: { getSession: async () => ({ user: { id: "account-a", isAnonymous: false } }), signInWithIdToken: async () => ({ user: { id: "account-b" } }) },
    store: { getState: () => ({ session: { userId: "account-a" }, setSession: () => undefined }) },
    softPrompt: { clear: async () => undefined },
    sync: { resume: async () => undefined },
    refreshState: async () => undefined,
    analytics: { track: () => undefined },
    planStore: fakeStore({ reset }),
  } as unknown as Services;
  await connectGoogle(s, { email: "b@example.test", name: "B" }, "restore");
  expect(reset).toHaveBeenCalledTimes(2);
});

it("marks the plan's review done only when the queue is empty or today's ratings reach its cards", async () => {
  const markDoneLocal = vi.fn(async () => undefined);
  const plan = { items: [{ id: "review", kind: "review", ref: { cards: 24 } }] };
  const store = fakeStore({ plan, doneIds: new Set(), markDoneLocal });
  await markReviewDone(store, { queue: 4, ratedToday: 20 });
  expect(markDoneLocal).not.toHaveBeenCalled();
  await markReviewDone(store, { queue: 4, ratedToday: 24 });
  await markReviewDone(store, { queue: 0, ratedToday: 3 });
  expect(markDoneLocal).toHaveBeenCalledTimes(2);
  expect(markDoneLocal).toHaveBeenCalledWith("review");
});

it("checks the plan's day when the page is shown again or focused", () => {
  const refreshIfDayChanged = vi.fn(async () => false);
  const stop = watchPlanDay(fakeStore({ refreshIfDayChanged }));
  document.dispatchEvent(new Event("visibilitychange"));
  window.dispatchEvent(new Event("focus"));
  expect(refreshIfDayChanged).toHaveBeenCalledTimes(2);
  stop();
  window.dispatchEvent(new Event("focus"));
  expect(refreshIfDayChanged).toHaveBeenCalledTimes(2);
});

it("fake API: sends `swapped` on every item and refuses a change for another day", async () => {
  const { store, call, auth } = await setup();
  await store.getState().load();
  await store.getState().swap("learn:fx.chapter-a.topic-a", "learn:fx.chapter-a.topic-b");
  const wire = (await (await call("/v1/plan/today", { headers: auth })).json()) as { day: string; items: { id: string; swapped: boolean }[] };
  expect(wire.items.map((i) => [i.id, i.swapped])).toEqual([["learn:fx.chapter-a.topic-b", true]]);
  const other = await call("/v1/plan/today/changes", { method: "POST", headers: auth, body: JSON.stringify({ kind: "time", minutes: 20, day: "2000-01-01" }) });
  expect(other.status).toBe(409);
  expect(await other.json()).toMatchObject({ code: "plan_day_mismatch", day: wire.day });
  const same = await call("/v1/plan/today/changes", { method: "POST", headers: auth, body: JSON.stringify({ kind: "time", minutes: 20, day: wire.day }) });
  expect(((await same.json()) as { minutes: number }).minutes).toBe(20);
});
