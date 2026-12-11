import { describe, expect, it, vi } from 'vitest';

import {
  InMemoryStorage,
  PLAN_CACHE_KEY,
  PLAN_DONE_KEY,
  PLAN_PENDING_KEY,
  PlanChangeError,
  PlanHttpError,
  buildLocalPlan,
  comebackStartedPayload,
  createPlanStore,
  mapServerPlan,
  planHeroInputs,
  planItemDeepLink,
  planHttpApi,
  planWidgetItems,
  selectHero,
  showCountdown,
  type LocalPlanInput,
  type PendingPlanChange,
  type Plan,
  type PlanApi,
  type PlanChangeWire,
  type ServerPlanWire,
} from '../src';
import type { components } from '@smriti/api-client';

import { fakeFetch, jsonResponse } from './helpers';

// Compile-time checks against the generated client (`tsc -p tsconfig.test.json` fails on drift):
// the server's plan fits `ServerPlanWire`, and `PlanChangeWire` is the change body both ways.
type Schemas = components['schemas'];
type ChangeBody = Schemas['PlanTimeChange'] | Schemas['PlanSwapChange'];
export const planWireFits = (w: Schemas['TodayPlan']): ServerPlanWire => w;
export const changeBodyFits = (c: PlanChangeWire): ChangeBody => c;
export const changeBodyBack = (c: ChangeBody): PlanChangeWire => c;

const TODAY = '2026-11-01';
const N = { en: 'name', hi: 'नाम' };

/** The contract's JSON example (names are placeholders). */
const wire = (over: Partial<ServerPlanWire> = {}): ServerPlanWire => ({
  day: TODAY,
  source: 'server',
  goal_minutes: 10,
  minutes: 10,
  total_minutes: 17,
  generated_at: '2026-11-01T03:12:40.120Z',
  exam: { exam_profile_id: 'jee-main-2027', exam_name: N, days_left: 152 },
  items: [
    { id: 'review', kind: 'review', minutes: 4, ref: { cards: 24 }, route: 'MEM-03', subject_id: null, subject_name: null, name: null, questions: null, needs_internet: false, alternatives: [] },
    {
      id: 'learn:phy.kin.2', kind: 'learn', minutes: 7, ref: { topic_id: 'phy.kin.2', mode: 'deep_dive' }, route: 'LES-01',
      subject_id: 'physics', subject_name: N, name: N, questions: null, needs_internet: false,
      alternatives: [
        { alternative_id: 'learn:phy.kin.3', kind: 'learn', minutes: 6, ref: { topic_id: 'phy.kin.3', mode: 'deep_dive' }, route: 'LES-01', subject_id: 'physics', subject_name: N, name: N, questions: null, needs_internet: false },
      ],
    },
    {
      id: 'drill', kind: 'drill', minutes: 5, ref: { concept_ids: ['c1'] }, route: 'PRC-03', subject_id: 'physics', subject_name: N, name: N, questions: 5, needs_internet: false,
      alternatives: [{ alternative_id: 'drill:c2', kind: 'drill', minutes: 4, ref: { concept_ids: ['c2'] }, route: 'PRC-03', subject_id: 'physics', subject_name: N, name: N, questions: 4, needs_internet: false }],
    },
    { id: 'daily_challenge', kind: 'daily_challenge', minutes: 1, ref: {}, route: 'PRC-11', subject_id: null, subject_name: null, name: null, questions: null, needs_internet: true, alternatives: [] },
  ],
  done_ids: ['review'],
  time_options: [5, 10, 20, 30],
  rest_day: false,
  comeback_active: false,
  ...over,
});

const LOCAL: LocalPlanInput = {
  day: TODAY, goalMinutes: 10, reviewsDue: 12, comebackActive: false, secondsPerCard: 10,
  newTopic: { topicId: 'phy.kin.1', minutes: 5, mode: 'deep_dive' }, drill: { conceptIds: ['k1'], minutes: 3 }, mock: null, dailyChallengeOpen: true,
};

type Answer = ServerPlanWire | Error | Promise<ServerPlanWire>;

function setup(o: { online?: boolean; today?: () => Answer; change?: (c: PlanChangeWire) => Answer; input?: LocalPlanInput | null; storage?: InMemoryStorage } = {}) {
  const storage = o.storage ?? new InMemoryStorage();
  const env = { online: o.online ?? true, today: TODAY };
  const calls: { kind: 'today' | 'change'; change?: PlanChangeWire; key?: string }[] = [];
  const answer = async (a: Answer) => {
    const v = await a;
    if (v instanceof Error) throw v;
    return v;
  };
  const api: PlanApi = {
    today: () => {
      calls.push({ kind: 'today' });
      return answer(o.today ? o.today() : wire());
    },
    change: (change, key) => {
      calls.push({ kind: 'change', change, key });
      return answer(o.change ? o.change(change) : wire());
    },
  };
  const sent: [string, number][] = [];
  let n = 0;
  const store = createPlanStore({
    api,
    storage,
    today: () => env.today,
    clock: () => Date.parse('2026-11-01T05:00:00Z'),
    isOnline: () => env.online,
    newId: () => `key-${++n}`,
    localInput: async () => (o.input === undefined ? LOCAL : o.input),
    onChangeSent: (k, m) => sent.push([k, m]),
  });
  return { store, storage, env, calls, sent, s: () => store.getState() };
}

const ids = (p: Plan | null) => p?.items.map((i) => i.id);
const pendingOf = async (storage: InMemoryStorage) => ((await storage.session_state.get(PLAN_PENDING_KEY))?.data ?? []) as unknown as PendingPlanChange[];

describe('mapServerPlan', () => {
  it('maps snake_case to camelCase, ref keys included', () => {
    const p = mapServerPlan(wire());
    expect(p).toMatchObject({
      day: TODAY, source: 'server', goalMinutes: 10, minutes: 10, totalMinutes: 17, generatedAt: '2026-11-01T03:12:40.120Z',
      exam: { examProfileId: 'jee-main-2027', examName: N, daysLeft: 152 },
      doneIds: ['review'], timeOptions: [5, 10, 20, 30], restDay: false, comebackActive: false,
    });
    expect(p.items[1]).toEqual({
      id: 'learn:phy.kin.2', kind: 'learn', minutes: 7, ref: { topicId: 'phy.kin.2', mode: 'deep_dive' }, route: 'LES-01',
      subjectId: 'physics', subjectName: N, name: N, questions: null, needsInternet: false,
      alternatives: [{ alternativeId: 'learn:phy.kin.3', kind: 'learn', minutes: 6, ref: { topicId: 'phy.kin.3', mode: 'deep_dive' }, route: 'LES-01', subjectId: 'physics', subjectName: N, name: N, questions: null, needsInternet: false }],
    });
    expect(p.items[2]?.ref).toEqual({ conceptIds: ['c1'] });
    expect(p.items[0]?.ref).toEqual({ cards: 24 });
    expect(p.items[3]?.ref).toEqual({});
  });

  it('tolerates missing optional keys and drops unknown kinds', () => {
    const p = mapServerPlan({
      day: TODAY, goal_minutes: 15, total_minutes: 3,
      items: [
        { id: 'review', kind: 'review', minutes: 2, route: 'MEM-02' },
        { id: 'x', kind: 'future_kind', minutes: 1, route: 'NEW-01', ref: {} },
      ],
    });
    expect(p).toMatchObject({ source: 'server', minutes: 15, exam: null, doneIds: [], restDay: false, comebackActive: false });
    expect(p.timeOptions).toBeUndefined();
    expect(p.generatedAt).toBeUndefined();
    expect(p.items).toEqual([{ id: 'review', kind: 'review', minutes: 2, ref: {}, route: 'MEM-02', subjectId: null, subjectName: null, name: null, questions: null, needsInternet: false, alternatives: [] }]);
    expect(mapServerPlan(wire({ exam: { exam_profile_id: 'e', exam_name: N } })).exam?.daysLeft).toBeNull();
    // A name with one language uses it for both; no language at all is no name.
    const named = mapServerPlan({ day: TODAY, goal_minutes: 5, total_minutes: 1, items: [{ id: 'drill', kind: 'drill', minutes: 1, route: 'PRC-03', name: { en: 'x' }, subject_name: {} }] });
    expect(named.items[0]).toMatchObject({ name: { en: 'x', hi: 'x' }, subjectName: null });
  });
});

describe('buildLocalPlan: exam soon bias (contract parity)', () => {
  const input: LocalPlanInput = {
    day: TODAY, goalMinutes: 5, reviewsDue: 0, comebackActive: false, secondsPerCard: 10,
    newTopic: { topicId: 't', minutes: 7, mode: 'deep_dive' }, drill: { conceptIds: ['c'], minutes: 5 }, mock: null, dailyChallengeOpen: false,
  };
  it('without a close exam the topic is fitted first', () => {
    expect(ids(buildLocalPlan(input))).toEqual(['learn:t']);
    expect(ids(buildLocalPlan({ ...input, examDaysLeft: 61 }))).toEqual(['learn:t']);
    expect(ids(buildLocalPlan({ ...input, examDaysLeft: null }))).toEqual(['learn:t']);
  });
  it('at 60 days or less the drill is fitted first; the screen order stays', () => {
    expect(ids(buildLocalPlan({ ...input, examDaysLeft: 60 }))).toEqual(['drill']);
    // Review 4 + drill 5 <= 10, then the topic while time is left: all three, in screen order.
    const p = buildLocalPlan({ ...input, minutes: 10, reviewsDue: 24, examDaysLeft: 30 });
    expect(ids(p)).toEqual(['review', 'learn:t', 'drill']);
    expect(p).toMatchObject({ goalMinutes: 5, minutes: 10, totalMinutes: 16 });
    expect(ids(buildLocalPlan({ ...input, minutes: 10, reviewsDue: 24 }))).toEqual(['review', 'learn:t']);
  });
});

describe('plan helpers', () => {
  it('hero inputs: the unfinished topic and plan done', () => {
    const p = mapServerPlan(wire());
    expect(planHeroInputs(p, new Set(['review']))).toEqual({ planTopic: { topicId: 'phy.kin.2', mode: 'deep_dive', minutes: 7 }, planDone: false });
    expect(planHeroInputs(p, new Set(['learn:phy.kin.2'])).planTopic).toBeNull();
    expect(planHeroInputs(p, new Set(p.items.map((i) => i.id)))).toEqual({ planTopic: null, planDone: true });
    expect(planHeroInputs(null, new Set())).toEqual({ planTopic: null, planDone: false });
    const local = buildLocalPlan({ ...LOCAL, newTopic: { topicId: 'r', minutes: 2, mode: 'quick_revision' } });
    expect(planHeroInputs(local, new Set()).planTopic).toEqual({ topicId: 'r', mode: 'quick_revision', minutes: 2 });
    // Fits the existing selectHero input.
    const hero = selectHero({
      today: TODAY, hour: 10, lessonsBeyondOnboarding: 3, todayQualified: false, restDayToday: false, streakRiskHour: null, quietHoursStartHour: 22,
      reviewsDueToday: 0, reviewHeroMinCards: null, reviewsToQualify: 10, todayReviewDone: false, comebackChunkWaiting: false, dailyChallengeOpen: false,
      dailyChallengeDone: false, biteInProgress: null, continueMaxAgeDays: null, goalRingFull: false, nextTopicInChapter: null, learnedTopicForRevision: null,
      shortestFreeBite: null, plantResting: false, ...planHeroInputs(p, new Set(['review'])),
    });
    expect(hero).toEqual({ kind: 'next_topic', action: { type: 'lesson', topic: { topicId: 'phy.kin.2', mode: 'deep_dive', minutes: 7 } } });
  });

  it('countdown only when days left is a number', () => {
    expect(showCountdown(mapServerPlan(wire()))).toBe(true);
    expect(showCountdown(mapServerPlan(wire({ exam: { exam_profile_id: 'e', exam_name: N, days_left: null } })))).toBe(false);
    expect(showCountdown(mapServerPlan(wire({ exam: null })))).toBe(false);
    expect(showCountdown(buildLocalPlan(LOCAL))).toBe(false);
    expect(showCountdown(null)).toBe(false);
  });

  it('widget items for every kind, with deep links', () => {
    const p = mapServerPlan(wire({ items: [...wire().items, { id: 'mock:m1', kind: 'mock', minutes: 20, ref: { mock_id: 'm1' }, route: 'MOCK-02', name: N }] }));
    const t = vi.fn((key: string, vars: Record<string, string | number>) => `${key}|${Object.values(vars).join(',')}`);
    const items = planWidgetItems(p, { locale: 'hi', t, subjectFamily: () => 'physics' });
    expect(items).toEqual([
      { title: 'learn:HOME-02.item_reviews|24', subject_family: 'memory', minutes: 4, deep_link: '/review' },
      { title: 'learn:HOME-02.item_learn|नाम', subject_family: 'physics', minutes: 7, deep_link: '/lesson/phy.kin.2' },
      { title: 'learn:HOME-02.item_drill|नाम', subject_family: 'physics', minutes: 5, deep_link: '/drill?concepts=c1&source=plan&count=5' },
      { title: 'learn:HOME-02.item_daily_challenge|', subject_family: 'physics', minutes: 1, deep_link: '/challenge' },
      { title: 'learn:HOME-02.item_mock|नाम', subject_family: 'physics', minutes: 20, deep_link: '/mock/m1' },
    ]);
    // Local items have no server name: the app names them, or they are left out.
    const local = buildLocalPlan({ ...LOCAL, comebackActive: true, newTopic: { topicId: 'r', minutes: 2, mode: 'quick_revision' } });
    expect(planWidgetItems(local, { locale: 'en', t, subjectFamily: () => 'x' }).map((i) => i.deep_link)).toEqual(['/comeback', '/challenge']);
    expect(planWidgetItems(local, { locale: 'en', t, subjectFamily: () => 'x', nameOf: () => 'n' }).map((i) => i.deep_link)).toEqual([
      '/comeback', '/lesson/r?mode=quick_revision', '/drill?concepts=k1&source=plan', '/challenge',
    ]);
  });

  it('comeback_plan_started carries the plan window, within the server limits', () => {
    expect(comebackStartedPayload({ total: 240 }, 12.9)).toEqual({ days_away: 12, cards: 240 });
    expect(comebackStartedPayload({ total: 240, startDay: TODAY, planDays: 5, dailyChunk: 48 }, 9)).toEqual({ days_away: 9, cards: 240, start_day: TODAY, plan_days: 5, daily_chunk: 48 });
    expect(comebackStartedPayload({ total: 9, startDay: TODAY, planDays: 90, dailyChunk: 1800 }, 1)).toMatchObject({ plan_days: 60, daily_chunk: 1000 });
  });
});

describe('plan store: load', () => {
  it('shows the cache at once, then the server plan, and caches it', async () => {
    let release: (w: ServerPlanWire) => void = () => {};
    const gate = new Promise<ServerPlanWire>((r) => (release = r));
    const t = setup({ today: () => gate });
    const cached = { ...buildLocalPlan(LOCAL), source: 'server' as const, doneIds: ['daily_challenge'] };
    await t.storage.session_state.put({ key: PLAN_CACHE_KEY, data: cached as never, updated_at: 'x' });
    const loading = t.s().load();
    await vi.waitFor(() => expect(t.s().plan).toEqual(cached));
    release(wire());
    const plan = await loading;
    expect(plan?.source).toBe('server');
    expect(ids(t.s().plan)).toEqual(['review', 'learn:phy.kin.2', 'drill', 'daily_challenge']);
    // Same-day done ids are kept, so the set never shrinks.
    expect([...t.s().doneIds].sort()).toEqual(['daily_challenge', 'review']);
    expect(((await t.storage.session_state.get(PLAN_CACHE_KEY))?.data as unknown as Plan).source).toBe('server');
  });

  it('a past day in the cache is not shown', async () => {
    const t = setup({ online: false });
    await t.storage.session_state.put({ key: PLAN_CACHE_KEY, data: { ...mapServerPlan(wire()), day: '2026-10-31' } as never, updated_at: 'x' });
    const plan = await t.s().load();
    expect(plan).toMatchObject({ day: TODAY, source: 'local' });
  });

  it('offline: the local plan, no request', async () => {
    const t = setup({ online: false });
    const plan = await t.s().load();
    expect(plan?.source).toBe('local');
    expect(ids(plan)).toEqual(['review', 'learn:phy.kin.1', 'drill', 'daily_challenge']);
    expect(t.calls).toEqual([]);
  });

  it('empty server plan: the local plan, with the server exam and time options', async () => {
    const t = setup({ today: () => wire({ items: [], done_ids: [] }) });
    const plan = await t.s().load();
    expect(plan).toMatchObject({ source: 'local', exam: { daysLeft: 152 }, timeOptions: [5, 10, 20, 30] });
    expect(plan?.items.length).toBeGreaterThan(0);
    expect(showCountdown(plan)).toBe(true);
  });

  it('403 plan_not_for_age: the local plan', async () => {
    const t = setup({ today: () => new PlanHttpError(403, 'plan_not_for_age') });
    expect((await t.s().load())?.source).toBe('local');
  });

  it('a network error keeps the cached plan; with no cache, the local plan', async () => {
    const t = setup({ today: () => new TypeError('fetch failed') });
    expect((await t.s().load())?.source).toBe('local');
    const t2 = setup({ today: () => new PlanHttpError(503, 'unavailable') });
    await t2.storage.session_state.put({ key: PLAN_CACHE_KEY, data: mapServerPlan(wire()) as never, updated_at: 'x' });
    expect((await t2.s().load())?.source).toBe('server');
  });

  it('no local input and no server plan: null, never a crash', async () => {
    const t = setup({ online: false, input: null });
    expect(await t.s().load()).toBeNull();
  });
});

describe('plan store: done ids', () => {
  it('server done ids and local done ids; the union never shrinks and survives a restart', async () => {
    let done = ['review'];
    const t = setup({ today: () => wire({ done_ids: done }) });
    await t.s().load();
    await t.s().markDoneLocal('learn:phy.kin.2');
    expect([...t.s().doneIds].sort()).toEqual(['learn:phy.kin.2', 'review']);
    done = [];
    await t.s().load();
    expect([...t.s().doneIds].sort()).toEqual(['learn:phy.kin.2', 'review']);
    // A new store on the same device, offline.
    const t2 = setup({ online: false, storage: t.storage });
    await t2.s().load();
    expect([...t2.s().doneIds].sort()).toEqual(['learn:phy.kin.2', 'review']);
    // Local done ids belong to their day.
    t2.env.today = '2026-11-02';
    await t2.s().load();
    expect(t2.s().doneIds.has('learn:phy.kin.2')).toBe(false);
  });
});

describe('plan store: changes', () => {
  it('time online: POST with an idempotency key, then the server plan', async () => {
    const t = setup({ change: (c) => wire({ minutes: c.kind === 'time' ? c.minutes : 10 }) });
    await t.s().load();
    const plan = await t.s().changeTime(20);
    expect(t.calls.at(-1)).toEqual({ kind: 'change', change: { kind: 'time', minutes: 20, day: TODAY }, key: 'key-1' });
    expect(plan).toMatchObject({ source: 'server', minutes: 20 });
    expect(t.sent).toEqual([['time', 20]]);
    expect(await pendingOf(t.storage)).toEqual([]);
  });

  it('time offline: local rebuild that keeps done items, and a queued change', async () => {
    const t = setup();
    await t.s().load(); // server plan; review is done
    t.env.online = false;
    await t.s().markDoneLocal('drill');
    const plan = await t.s().changeTime(5);
    // The done review and drill keep their slots and their minutes count, as in the server's fit():
    // they already fill the 5 min, so the new topic stays out.
    expect(ids(plan)).toEqual(['review', 'drill', 'daily_challenge']);
    expect(plan).toMatchObject({ source: 'local', minutes: 5, exam: { daysLeft: 152 } });
    expect(plan?.totalMinutes).toBe((plan?.items ?? []).reduce((n, i) => n + i.minutes, 0));
    expect(await pendingOf(t.storage)).toEqual([{ day: TODAY, change: { kind: 'time', minutes: 5 }, key: 'key-1' }]);
    expect(t.sent).toEqual([]);
  });

  it('swap online and offline; offline checks the item and alternative', async () => {
    const t = setup({ change: () => wire({ items: wire().items.map((i) => (i.id === 'drill' ? { ...i, ref: { concept_ids: ['c2'] } } : i)) }) });
    await t.s().load();
    await t.s().swap('drill', 'drill:c2');
    expect(t.calls.at(-1)).toMatchObject({ change: { kind: 'swap', item_id: 'drill', alternative_id: 'drill:c2' } });
    expect(t.s().plan?.items[2]?.ref).toEqual({ conceptIds: ['c2'] });

    const off = setup();
    await off.s().load();
    off.env.online = false;
    const plan = await off.s().swap('learn:phy.kin.2', 'learn:phy.kin.3');
    expect(plan?.items[1]).toMatchObject({ id: 'learn:phy.kin.3', ref: { topicId: 'phy.kin.3' }, swapped: true, alternatives: [] });
    expect(plan?.totalMinutes).toBe(4 + 6 + 5 + 1);
    await off.s().swap('drill', 'drill:c2');
    expect(off.s().plan?.items[2]).toMatchObject({ id: 'drill', ref: { conceptIds: ['c2'] } });
    await expect(off.s().swap('nope', 'x')).rejects.toEqual(new PlanChangeError('unknown_item'));
    await expect(off.s().swap('learn:phy.kin.3', 'x')).rejects.toEqual(new PlanChangeError('unknown_alternative'));
    await expect(off.s().swap('review', 'x')).rejects.toEqual(new PlanChangeError('item_done'));
    expect((await pendingOf(off.storage)).map((p) => p.change.kind)).toEqual(['swap', 'swap']);
    // A later offline time change keeps the swapped items.
    expect(ids(await off.s().changeTime(5))).toEqual(['review', 'learn:phy.kin.3', 'drill', 'daily_challenge']);
  });

  it('a network error queues; a refusal reloads the server plan and queues nothing', async () => {
    const t = setup({ change: () => new TypeError('offline') });
    await t.s().load();
    await t.s().changeTime(20);
    expect((await pendingOf(t.storage)).length).toBe(1);
    const r = setup({ change: () => new PlanHttpError(409, 'item_done') });
    await r.s().load();
    const plan = await r.s().swap('learn:phy.kin.2', 'learn:phy.kin.3');
    expect(plan?.source).toBe('server');
    expect(ids(plan)).toContain('learn:phy.kin.2');
    expect(await pendingOf(r.storage)).toEqual([]);
  });
});

describe('plan store: pending replay', () => {
  it('replays time first, then swaps, with the offline keys; repeated flushes send nothing more', async () => {
    const t = setup();
    await t.s().load();
    t.env.online = false;
    await t.s().swap('learn:phy.kin.2', 'learn:phy.kin.3');
    await t.s().changeTime(20);
    t.env.online = true;
    t.calls.length = 0;
    const [a, b] = await Promise.all([t.s().flushPendingChanges(), t.s().flushPendingChanges()]);
    expect(a + b).toBe(2);
    expect(t.calls.map((c) => [c.change?.kind, c.key])).toEqual([['time', 'key-2'], ['swap', 'key-1']]);
    expect(t.sent.map((s) => s[0])).toEqual(['time', 'swap']);
    expect(await pendingOf(t.storage)).toEqual([]);
    expect(await t.s().flushPendingChanges()).toBe(0);
    expect(t.calls.length).toBe(2);
    expect(t.s().plan?.source).toBe('server');
  });

  it('drops a past day; keeps the rest after a network error; drops a refused one', async () => {
    const t = setup();
    const q: PendingPlanChange[] = [
      { day: '2026-10-31', change: { kind: 'time', minutes: 30 }, key: 'old' },
      { day: TODAY, change: { kind: 'swap', item_id: 'a', alternative_id: 'b' }, key: 's1' },
      { day: TODAY, change: { kind: 'time', minutes: 5 }, key: 't1' },
    ];
    await t.storage.session_state.put({ key: PLAN_PENDING_KEY, data: q as never, updated_at: 'x' });
    let fail: Error | null = new PlanHttpError(503, 'unavailable');
    const t2 = setup({ storage: t.storage, change: () => fail ?? wire() });
    expect(await t2.s().flushPendingChanges()).toBe(0);
    expect((await pendingOf(t.storage)).map((p) => p.key)).toEqual(['t1', 's1']);
    fail = new PlanHttpError(404, 'unknown_item');
    expect(await t2.s().flushPendingChanges()).toBe(0);
    expect(await pendingOf(t.storage)).toEqual([]);
    expect(t2.calls.filter((c) => c.kind === 'change').map((c) => c.key)).toEqual(['t1', 't1', 's1']);
    // A refused change means the screen is out of date: the server plan is read again.
    expect(t2.calls.at(-1)?.kind).toBe('today');
  });

  it('load sends pending changes before it reads the plan', async () => {
    const t = setup();
    await t.storage.session_state.put({ key: PLAN_PENDING_KEY, data: [{ day: TODAY, change: { kind: 'time', minutes: 20 }, key: 'k' }] as never, updated_at: 'x' });
    await t.s().load();
    expect(t.calls.map((c) => c.kind)).toEqual(['change', 'today']);
  });
});

describe('planHttpApi', () => {
  it('sends the token, the extra headers and the idempotency key; errors carry status and code', async () => {
    const { fetch, calls } = fakeFetch((url) => (url.endsWith('/changes') ? jsonResponse(422, { code: 'invalid_minutes', status: 422 }) : jsonResponse(200, wire())));
    const api = planHttpApi({ fetch, baseUrl: 'https://api.test/', tokens: { getAccessToken: async () => 'tok' }, headers: () => ({ 'X-App-Variant': 'jee' }) });
    expect((await api.today()).day).toBe(TODAY);
    expect(calls[0]).toMatchObject({ url: 'https://api.test/v1/plan/today', init: { method: 'GET', headers: { Authorization: 'Bearer tok', 'X-App-Variant': 'jee' } } });
    await expect(api.change({ kind: 'time', minutes: 7 }, 'idem-1')).rejects.toMatchObject({ status: 422, code: 'invalid_minutes' });
    expect(calls[1]).toMatchObject({ url: 'https://api.test/v1/plan/today/changes', body: { kind: 'time', minutes: 7 }, init: { method: 'POST', headers: { 'Idempotency-Key': 'idem-1', 'Content-Type': 'application/json' } } });
    const bad = planHttpApi({ fetch: fakeFetch(() => jsonResponse(200, { nope: 1 })).fetch, baseUrl: 'x', tokens: { getAccessToken: async () => null } });
    await expect(bad.today()).rejects.toMatchObject({ code: 'invalid_plan' });
  });
});

describe('plan store: day, swapped, reset, day change (fix round 1)', () => {
  it('the drill link carries the question count', () => {
    const drill = mapServerPlan(wire()).items[2]!;
    expect(planItemDeepLink(drill)).toBe('/drill?concepts=c1&source=plan&count=5');
    // A review item opens the review session (MEM-03); a comeback (MEM-02) opens its screen.
    const review = mapServerPlan(wire()).items[0]!;
    expect(planItemDeepLink(review)).toBe('/review');
    expect(planItemDeepLink({ ...review, route: 'MEM-02' })).toBe('/comeback');
    expect(planItemDeepLink({ ...drill, questions: null })).toBe('/drill?concepts=c1&source=plan');
  });

  it('maps `swapped`, and an offline time rebuild keeps a server-swapped item in its slot', async () => {
    const swappedWire = () => wire({ items: wire().items.map((i) => (i.id === 'learn:phy.kin.2' ? { ...i, swapped: true } : i)) });
    expect(mapServerPlan(swappedWire()).items[1]?.swapped).toBe(true);
    expect(mapServerPlan(wire()).items[1]?.swapped).toBeUndefined();
    const t = setup({ today: swappedWire });
    await t.s().load();
    t.env.online = false;
    expect(ids(await t.s().changeTime(5))).toEqual(['review', 'learn:phy.kin.2', 'daily_challenge']);
  });

  it("sends the plan's day in every change body, online and replayed (a day ahead of the device clock too)", async () => {
    const t = setup();
    await t.s().load();
    await t.s().changeTime(20);
    expect(t.calls.at(-1)?.change).toEqual({ kind: 'time', minutes: 20, day: TODAY });
    t.env.online = false;
    await t.s().swap('learn:phy.kin.2', 'learn:phy.kin.3');
    t.env.online = true;
    await t.s().flushPendingChanges();
    expect(t.calls.at(-1)?.change).toEqual({ kind: 'swap', item_id: 'learn:phy.kin.2', alternative_id: 'learn:phy.kin.3', day: TODAY });
    await t.storage.session_state.put({ key: PLAN_PENDING_KEY, data: [{ day: '2026-11-02', change: { kind: 'time', minutes: 5 }, key: 'ahead' }] as never, updated_at: 'x' });
    await t.s().flushPendingChanges();
    expect(t.calls.at(-1)).toMatchObject({ key: 'ahead', change: { day: '2026-11-02' } });
  });

  it('409 plan_day_mismatch: the queued change is dropped and the server plan read again', async () => {
    const t = setup({ change: () => new PlanHttpError(409, 'plan_day_mismatch') });
    await t.storage.session_state.put({ key: PLAN_PENDING_KEY, data: [{ day: TODAY, change: { kind: 'time', minutes: 20 }, key: 'k' }] as never, updated_at: 'x' });
    await t.s().flushPendingChanges();
    expect(t.calls.map((c) => c.kind)).toEqual(['change', 'today']);
    expect(await pendingOf(t.storage)).toEqual([]);
    expect(t.s().plan?.source).toBe('server');
    const plan = await t.s().changeTime(5);
    expect(plan?.source).toBe('server');
    expect(t.calls.at(-1)?.kind).toBe('today');
    expect(await pendingOf(t.storage)).toEqual([]);
  });

  it('reset() forgets the plan, the local done ids and the pending changes; a late GET and queued work are ignored', async () => {
    let answer: () => Answer = () => wire();
    const t = setup({ today: () => answer() });
    await t.s().load();
    await t.s().markDoneLocal('drill');
    t.env.online = false;
    await t.s().changeTime(5);
    t.env.online = true;
    let release: (w: ServerPlanWire) => void = () => {};
    answer = () => new Promise<ServerPlanWire>((r) => (release = r));
    const todays = () => t.calls.filter((c) => c.kind === 'today').length;
    const before = todays();
    const loading = t.s().load();
    await vi.waitFor(() => expect(todays()).toBe(before + 1));
    const marking = t.s().markDoneLocal('learn:phy.kin.2');
    await t.s().reset();
    expect(t.s().plan).toBeNull();
    expect(t.s().doneIds.size).toBe(0);
    release(wire({ done_ids: ['review', 'drill'] }));
    await loading;
    await marking;
    expect(t.s().plan).toBeNull();
    expect(t.s().doneIds.size).toBe(0);
    for (const key of [PLAN_CACHE_KEY, PLAN_DONE_KEY, PLAN_PENDING_KEY]) expect(await t.storage.session_state.get(key)).toBeUndefined();
    // The next user starts clean.
    answer = () => wire({ done_ids: [] });
    expect((await t.s().load())?.source).toBe('server');
    expect(t.s().doneIds.size).toBe(0);
  });

  it('refreshIfDayChanged: no request on the same day; a past-day plan is reloaded without its done ids', async () => {
    let day = TODAY;
    const t = setup({ today: () => wire({ day, done_ids: day === TODAY ? ['review'] : [] }) });
    expect(await t.s().refreshIfDayChanged()).toBe(false);
    await t.s().load();
    await t.s().markDoneLocal('drill');
    const before = t.calls.length;
    expect(await t.s().refreshIfDayChanged()).toBe(false);
    expect(t.calls.length).toBe(before);
    day = '2026-11-02';
    t.env.today = day;
    expect(await t.s().refreshIfDayChanged()).toBe(true);
    expect(t.s().plan?.day).toBe(day);
    expect(t.s().doneIds.size).toBe(0);
  });
});
