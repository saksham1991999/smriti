/**
 * Today's plan service (HOME-02, HOME-03; `docs/contracts/plan.md`). One store per profile.
 *
 * Usage (web and mobile build it the same way, next to the SyncClient):
 *
 *   const planStore = createPlanStore({
 *     api: planHttpApi({ fetch, baseUrl: env.API_BASE_URL, tokens: { getAccessToken: () => auth.getAccessToken() },
 *                        headers: () => ({ 'X-App-Variant': variant.id, 'X-Device-Id': installId }) }),
 *     storage,                                    // the profile Storage (only session_state is used)
 *     today: () => app.today(), clock, isOnline: () => network.isOnline(),
 *     newId: createIdGenerator(crypto, clock),    // a fresh Idempotency-Key per change
 *     localInput: () => localPlanInput(app),      // the app's device facts as a LocalPlanInput, or null
 *     onChangeSent: (kind, minutes) => analytics.track('plan_changed', { change_kind: kind, minutes }),
 *   });
 *   network.subscribe((online) => { if (online) void planStore.getState().flushPendingChanges(); });
 *
 *   // The hook is the same in React DOM and React Native (`useStoreSelector` from '@smriti/app-core/react'):
 *   function usePlan() {
 *     useEffect(() => { void planStore.getState().load(); }, []);
 *     return { plan: useStoreSelector(planStore, (s) => s.plan), doneIds: useStoreSelector(planStore, (s) => s.doneIds) };
 *   }
 */
import { createStore, type StoreApi } from 'zustand/vanilla';

import type { Clock, Fetch, Logger } from '../platform';
import { silentLogger } from '../platform';
import type { Json, StorageTables } from '../storage/types';
import type { TokenSource } from '../sync/client';
import { toIso, type LocalDate } from '../time';
import {
  PLAN_SLOTS,
  alternativeToItem,
  buildLocalPlan,
  mapServerPlan,
  planSlot,
  sumMinutes,
  type LocalPlanInput,
  type Plan,
  type PlanChangeWire,
  type ServerPlanWire,
} from './plan';

/** `session_state` keys (the storage schema stays as it is). */
export const PLAN_CACHE_KEY = 'plan.today.v1';
export const PLAN_DONE_KEY = 'plan.done_local.v1';
export const PLAN_PENDING_KEY = 'plan.pending_changes.v1';

/**
 * The two plan endpoints. Errors must carry a numeric `status` and a string `code` (as
 * `PlanHttpError` and api-client's `ApiError` do); an error with no `status` counts as a network error.
 */
export interface PlanApi {
  /** `GET /v1/plan/today`. */
  today(): Promise<ServerPlanWire>;
  /** `POST /v1/plan/today/changes` with the `Idempotency-Key` header. */
  change(change: PlanChangeWire, idempotencyKey: string): Promise<ServerPlanWire>;
}

/** A change made offline, sent when the app is online again on the same local day. */
export interface PendingPlanChange {
  /** The plan's local day when the change was made; sent as the body's `day`. */
  day: LocalDate;
  change: PlanChangeWire;
  key: string;
}

export class PlanChangeError extends Error {
  constructor(readonly code: 'no_plan' | 'unknown_item' | 'unknown_alternative' | 'item_done') {
    super(code);
  }
}

export interface PlanServiceDeps {
  api: PlanApi;
  storage: Pick<StorageTables, 'session_state'>;
  /** The device's local day in the profile time zone. */
  today: () => LocalDate;
  clock: Clock;
  isOnline: () => boolean;
  /** Idempotency keys (UUIDs). */
  newId: () => string;
  /** The device facts for the offline plan; null when there is nothing to build from. */
  localInput: () => Promise<LocalPlanInput | null>;
  /** Each change the server accepted (online or replayed): send `plan_changed` here. */
  onChangeSent?: (kind: PlanChangeWire['kind'], minutes: number) => void;
  logger?: Logger;
}

export interface PlanState {
  /** Today's plan: the cache first, then the server's, else the local plan. */
  plan: Plan | null;
  /** Server done ids and this device's done ids for today. Never shrinks during a day. */
  doneIds: ReadonlySet<string>;
  /** Shows the cache at once, then refreshes (sends pending changes first). Resolves to the final plan. */
  load(): Promise<Plan | null>;
  /** An item finished on this device (before its events sync). */
  markDoneLocal(itemId: string): Promise<void>;
  /** HOME-03 time. Offline or on a network error, rebuilds the local plan and queues the change. */
  changeTime(minutes: number): Promise<Plan | null>;
  /** HOME-03 swap. Throws `PlanChangeError` when the item or alternative is not in the plan. */
  swap(itemId: string, alternativeId: string): Promise<Plan | null>;
  /** Sends the queued changes (time first, then swaps). Safe to call any time. Returns how many were sent. */
  flushPendingChanges(): Promise<number>;
  /**
   * For focus and `visibilitychange`: when the plan on screen is from a past day, drops it and its
   * done ids and loads today's. Cheap otherwise (no request). Resolves true when it reloaded.
   */
  refreshIfDayChanged(): Promise<boolean>;
  /**
   * Sign-out, or sign-in to another account: forgets the cached plan, this device's done ids and the
   * pending changes (the three `plan.*` session keys). A request still running is ignored when it ends.
   */
  reset(): Promise<void>;
}

export type PlanStore = StoreApi<PlanState>;

function statusOf(err: unknown): number {
  const s = typeof err === 'object' && err !== null ? (err as { status?: unknown }).status : undefined;
  return typeof s === 'number' ? s : 0;
}

function codeOf(err: unknown): string {
  const c = typeof err === 'object' && err !== null ? (err as { code?: unknown }).code : undefined;
  if (typeof c === 'string') return c;
  return statusOf(err) ? `http_${statusOf(err)}` : 'network_error';
}

/** Network errors, 401 (the session is being refreshed), 408, 429 and 5xx: keep the change for later. */
function isRetryable(err: unknown): boolean {
  const s = statusOf(err);
  return s === 0 || s === 401 || s === 408 || s === 429 || s >= 500;
}

/** The server facts a local plan keeps from the plan it replaces. */
function serverFacts(p: Plan | null | undefined): Partial<Plan> {
  return p ? { exam: p.exam, timeOptions: p.timeOptions, restDay: p.restDay, comebackActive: p.comebackActive } : {};
}

export function createPlanStore(deps: PlanServiceDeps): PlanStore {
  const log = deps.logger ?? silentLogger;
  const ss = deps.storage.session_state;
  // `reset()` starts a new generation: work from an older one (a late GET for the last user) is dropped.
  let generation = 0;
  let opGen = 0;
  const alive = () => opGen === generation;
  const read = async <T>(key: string): Promise<T | null> => ((await ss.get(key))?.data as T | undefined) ?? null;
  const write = (key: string, data: unknown) => (alive() ? ss.put({ key, data: data as Json, updated_at: toIso(deps.clock()) }) : Promise.resolve());
  const localDone = async (): Promise<string[]> => {
    const rec = await read<{ day: LocalDate; ids: string[] }>(PLAN_DONE_KEY);
    return rec && rec.day === deps.today() ? rec.ids : [];
  };
  const pending = async () => (await read<PendingPlanChange[]>(PLAN_PENDING_KEY)) ?? [];
  // The server's day can run ahead of the device clock (contract "Clock skew"); an older day is stale.
  const isCurrent = (p: Plan | null): p is Plan => p !== null && p.day >= deps.today();

  // One change at a time, so a refresh never overwrites a change made while it ran. Work queued
  // before a `reset()` never runs; it resolves to `stale`.
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>, stale: T): Promise<T> => {
    const g = generation;
    const run = chain.then(() => {
      if (g !== generation) return stale;
      opGen = g;
      return fn();
    });
    chain = run.catch(() => undefined);
    return run;
  };

  return createStore<PlanState>()((set, get) => {
    const doneSet = async (plan: Plan) => new Set([...(plan.doneIds ?? []), ...(await localDone())]);

    /** Shows and caches a plan. Done ids of the same day are kept, so they only grow. */
    const show = async (next: Plan): Promise<Plan> => {
      const prev = get().plan;
      const carried = prev && prev.day === next.day ? (prev.doneIds ?? []) : [];
      const plan: Plan = { ...next, doneIds: [...new Set([...carried, ...(next.doneIds ?? [])])] };
      await write(PLAN_CACHE_KEY, plan);
      const doneIds = await doneSet(plan);
      if (alive()) set({ plan, doneIds });
      return plan;
    };

    /** The local plan: today's local plan when it has items (stable for the day), else a new build. */
    const fallback = async (server?: Plan): Promise<Plan | null> => {
      const cur = get().plan;
      if (isCurrent(cur) && cur.source === 'local' && cur.items.length > 0) return show({ ...cur, ...serverFacts(server) });
      const input = await deps.localInput();
      if (!input) return isCurrent(cur) ? cur : null;
      const base = server ?? cur;
      const examDaysLeft = input.examDaysLeft ?? base?.exam?.daysLeft ?? null;
      return show({ ...buildLocalPlan({ ...input, minutes: server?.minutes ?? input.minutes, examDaysLeft }), ...serverFacts(base) });
    };

    /** An empty server plan means nothing to plan from: show the device plan (HOME-02 empty state). */
    const accept = (wire: ServerPlanWire): Promise<Plan | null> => {
      const plan = mapServerPlan(wire);
      return plan.items.length > 0 ? show(plan) : fallback(plan);
    };

    const rebuildLocal = async (minutes: number): Promise<Plan | null> => {
      const prev = get().plan;
      const input = await deps.localInput();
      if (!input) return prev ? show({ ...prev, minutes }) : null;
      const fresh = buildLocalPlan({ ...input, minutes, examDaysLeft: input.examDaysLeft ?? prev?.exam?.daysLeft ?? null });
      // Done and swapped items stay in their slots, as in the server's rebuild.
      // ponytail: kept items do not count toward fitting the new ones (the server's rebuild counts them).
      const done = get().doneIds;
      const kept = new Map((prev?.items ?? []).filter((i) => i.swapped || done.has(i.id)).map((i) => [planSlot(i.kind), i]));
      const fresher = new Map(fresh.items.map((i) => [planSlot(i.kind), i]));
      const items = PLAN_SLOTS.flatMap((s) => {
        const i = kept.get(s) ?? fresher.get(s);
        return i ? [i] : [];
      });
      return show({ ...serverFacts(prev), ...fresh, doneIds: prev?.doneIds ?? [], items, totalMinutes: sumMinutes(items) });
    };

    const swapLocal = (itemId: string, alternativeId: string): Promise<Plan> => {
      const plan = get().plan;
      if (!plan) throw new PlanChangeError('no_plan');
      const item = plan.items.find((i) => i.id === itemId);
      if (!item) throw new PlanChangeError('unknown_item');
      if (get().doneIds.has(itemId)) throw new PlanChangeError('item_done');
      const alt = item.alternatives?.find((a) => a.alternativeId === alternativeId);
      if (!alt) throw new PlanChangeError('unknown_alternative');
      const items = plan.items.map((i) => (i === item ? alternativeToItem(alt) : i));
      return show({ ...plan, items, totalMinutes: sumMinutes(items) });
    };

    const applyLocal = async (c: PlanChangeWire) => (c.kind === 'time' ? rebuildLocal(c.minutes) : swapLocal(c.item_id, c.alternative_id));

    const sent = (c: PlanChangeWire, wire: ServerPlanWire) => deps.onChangeSent?.(c.kind, wire.minutes ?? wire.goal_minutes);

    const change = async (c: PlanChangeWire): Promise<Plan | null> => {
      const key = deps.newId();
      const day = get().plan?.day ?? deps.today();
      if (deps.isOnline()) {
        try {
          const wire = await deps.api.change({ ...c, day }, key);
          sent(c, wire);
          return wire.items.length > 0 ? show(mapServerPlan(wire)) : applyLocal(c);
        } catch (err) {
          if (statusOf(err) === 403) return applyLocal(c); // plan_not_for_age: the device plan only
          if (!isRetryable(err)) {
            // The server's plan differs from the one on screen (unknown or done item, or another day:
            // 409 plan_day_mismatch): show the server's.
            log.warn('plan.change_refused', { code: codeOf(err) });
            return deps.api.today().then(accept, () => get().plan);
          }
        }
      }
      const plan = await applyLocal(c);
      await write(PLAN_PENDING_KEY, [...(await pending()), { day, change: c, key } satisfies PendingPlanChange]);
      return plan;
    };

    const flushNow = async (): Promise<number> => {
      const today = deps.today();
      const all = await pending();
      // Time changes first, then swaps (contract "Offline changes"); a past day's changes are dropped.
      // The server checks `day` again (409 plan_day_mismatch), so a plan day ahead of this clock still goes.
      const ofKind = (k: PlanChangeWire['kind']) => all.filter((p) => p.day >= today && p.change.kind === k);
      const queue = [...ofKind('time'), ...ofKind('swap')];
      if (queue.length !== all.length) await write(PLAN_PENDING_KEY, queue);
      let count = 0;
      let refused = false;
      let last: ServerPlanWire | null = null;
      for (const [i, p] of queue.entries()) {
        if (!deps.isOnline() || !alive()) break;
        try {
          last = await deps.api.change({ ...p.change, day: p.day }, p.key);
          count += 1;
          sent(p.change, last);
        } catch (err) {
          if (isRetryable(err)) break;
          refused = true;
          log.warn('plan.change_dropped', { code: codeOf(err) });
        }
        await write(PLAN_PENDING_KEY, queue.slice(i + 1));
      }
      // A refused change (another day, an unknown or done item) means the screen is out of date.
      if (refused) await deps.api.today().then(accept, () => null);
      else if (last && last.items.length > 0) await show(mapServerPlan(last));
      return count;
    };

    return {
      plan: null,
      doneIds: new Set<string>(),
      async load() {
        const g = generation;
        const cached = await read<Plan>(PLAN_CACHE_KEY);
        if (isCurrent(cached)) {
          const doneIds = await doneSet(cached);
          if (g === generation) set({ plan: cached, doneIds });
        }
        return serial(async () => {
          if (deps.isOnline()) {
            try {
              await flushNow();
              return await accept(await deps.api.today());
            } catch (err) {
              if (statusOf(err) === 403) return fallback(); // plan_not_for_age
              log.warn('plan.refresh_failed', { code: codeOf(err) });
            }
          }
          const cur = get().plan;
          return isCurrent(cur) ? cur : fallback();
        }, null);
      },
      markDoneLocal(itemId) {
        return serial(async () => {
          const ids = await localDone();
          if (!ids.includes(itemId)) await write(PLAN_DONE_KEY, { day: deps.today(), ids: [...ids, itemId] });
          if (alive()) set({ doneIds: new Set([...get().doneIds, itemId]) });
        }, undefined);
      },
      changeTime(minutes) {
        return serial(() => change({ kind: 'time', minutes }), null);
      },
      swap(itemId, alternativeId) {
        return serial(() => change({ kind: 'swap', item_id: itemId, alternative_id: alternativeId }), null);
      },
      flushPendingChanges() {
        return serial(flushNow, 0);
      },
      async refreshIfDayChanged() {
        const p = get().plan;
        if (!p || isCurrent(p)) return false;
        set({ plan: null, doneIds: new Set<string>() });
        await get().load();
        return true;
      },
      async reset() {
        generation += 1;
        set({ plan: null, doneIds: new Set<string>() });
        await Promise.all([PLAN_CACHE_KEY, PLAN_DONE_KEY, PLAN_PENDING_KEY].map((k) => ss.delete(k)));
      },
    };
  });
}

// ── HTTP adapter ─────────────────────────────────────────────────────────────

export class PlanHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

export interface PlanHttpOptions {
  fetch: Fetch;
  /** API base URL without `/v1`. */
  baseUrl: string;
  tokens: Pick<TokenSource, 'getAccessToken'>;
  /** Extra headers (`X-App-Variant`, `X-Device-Id`, app version). Never personal data. */
  headers?: () => Record<string, string>;
}

const isPlanWire = (v: unknown): v is ServerPlanWire =>
  typeof v === 'object' && v !== null && typeof (v as { day?: unknown }).day === 'string' && Array.isArray((v as { items?: unknown }).items);

/** `PlanApi` over the app-core `Fetch` port. Apps may use api-client instead once it has the plan routes. */
export function planHttpApi(o: PlanHttpOptions): PlanApi {
  const call = async (method: 'GET' | 'POST', path: string, body?: PlanChangeWire, key?: string): Promise<ServerPlanWire> => {
    const token = await o.tokens.getAccessToken();
    const headers: Record<string, string> = { Accept: 'application/json', ...(o.headers?.() ?? {}) };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body) headers['Content-Type'] = 'application/json';
    if (key) headers['Idempotency-Key'] = key;
    const res = await o.fetch(`${o.baseUrl.replace(/\/+$/, '')}${path}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
    const json: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const code = (json as { code?: unknown } | null)?.code;
      throw new PlanHttpError(res.status, typeof code === 'string' ? code : `http_${res.status}`);
    }
    if (!isPlanWire(json)) throw new PlanHttpError(502, 'invalid_plan');
    return json;
  };
  return {
    today: () => call('GET', '/v1/plan/today'),
    change: (c, key) => call('POST', '/v1/plan/today/changes', c, key),
  };
}

/**
 * MEM-04 (contract "Done tracking"): the plan's review item is done
 * when today's queue is empty or today's ratings reach its card count. A capped session is not enough.
 */
export async function markReviewDone(store: PlanStore, left: { queue: number; ratedToday: number }): Promise<void> {
  const st = store.getState();
  const item = st.plan?.items.find((i) => i.kind === 'review');
  if (!item || st.doneIds.has(item.id)) return;
  if (left.queue === 0 || left.ratedToday >= (item.ref.cards ?? 0)) await st.markDoneLocal(item.id);
}
