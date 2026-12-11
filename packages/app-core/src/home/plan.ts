import type { WidgetPlanItem } from '../notify/widget';
import type { Locale } from '../sync/types';
import type { LocalDate } from '../time';
import type { HeroInput, TopicRef } from './hero';

/**
 * Today's plan (HOME-02, HOME-03; contract `docs/contracts/plan.md`). Online,
 * `GET /v1/plan/today` wins (`mapServerPlan`); offline, app-core builds a local plan with the same
 * item kinds, ids, order and fitting rule (`buildLocalPlan`). The service that loads, caches and
 * changes the plan is in `planService.ts`.
 */

export type PlanItemKind = 'review' | 'learn' | 'revise' | 'drill' | 'mock' | 'daily_challenge';
export type PlanRoute = 'MEM-02' | 'MEM-03' | 'LES-01' | 'LRN-07' | 'PRC-03' | 'MOCK-02' | 'PRC-11';
export type PlanLessonMode = 'deep_dive' | 'quick_revision';
/** A server-sent name in both languages. */
export interface LocalizedName {
  en: string;
  hi: string;
}

export interface PlanItemRef {
  topicId?: string;
  conceptIds?: string[];
  mockId?: string;
  cards?: number;
  mode?: PlanLessonMode;
}

/** A swap choice for HOME-03: the item fields except `id` and `alternatives`. */
export interface PlanAlternative {
  alternativeId: string;
  kind: PlanItemKind;
  minutes: number;
  ref: PlanItemRef;
  route: PlanRoute;
  subjectId?: string | null;
  subjectName?: LocalizedName | null;
  name?: LocalizedName | null;
  questions?: number | null;
  needsInternet?: boolean;
}

export interface PlanItem {
  id: string;
  kind: PlanItemKind;
  minutes: number;
  /** `topic_id`, concept ids, mock id or card count, depending on kind. */
  ref: PlanItemRef;
  /** Screen the item opens (learn flow §8 routes). */
  route: PlanRoute;
  /** Server items only (local items leave these out): the meta line and the title. */
  subjectId?: string | null;
  subjectName?: LocalizedName | null;
  name?: LocalizedName | null;
  /** Drill only: questions to start in PRC-03. */
  questions?: number | null;
  /** Always needs the network (mock, daily challenge). Apps also check their own bundles. */
  needsInternet?: boolean;
  /** HOME-03 swap choices. Empty or missing: hide [Swap]. */
  alternatives?: PlanAlternative[];
  /** Set on the device by an offline swap, so a local time rebuild keeps the item. */
  swapped?: boolean;
}

export interface PlanExam {
  examProfileId: string;
  examName: LocalizedName;
  /** Null with no target date or a past date: no countdown. */
  daysLeft: number | null;
}

export interface Plan {
  day: LocalDate;
  /** The profile daily goal. The plan never changes it. */
  goalMinutes: number;
  items: PlanItem[];
  totalMinutes: number;
  source: 'server' | 'local';
  /** The time the plan is fitted to (HOME-03 "Time I have today"); defaults to `goalMinutes`. */
  minutes?: number;
  /** Null for "Just curious"; missing on a plan built only on the device. */
  exam?: PlanExam | null;
  /** Server done ids. Use the service's `doneIds`, which adds this device's own. */
  doneIds?: string[];
  /** `plan.time_options`; missing on a local plan (read the flag instead). */
  timeOptions?: number[];
  restDay?: boolean;
  comebackActive?: boolean;
  generatedAt?: string;
}

export interface LocalPlanInput {
  day: LocalDate;
  goalMinutes: number;
  /** The time to fit; defaults to `goalMinutes`. */
  minutes?: number;
  /** Today's capped review count, or the comeback chunk. */
  reviewsDue: number;
  comebackActive: boolean;
  secondsPerCard: number;
  newTopic: { topicId: string; minutes: number; mode: PlanLessonMode } | null;
  drill: { conceptIds: string[]; minutes: number } | null;
  mock: { mockId: string; minutes: number } | null;
  dailyChallengeOpen: boolean;
  /** Days to the exam. At `EXAM_SOON_DAYS` or less the drill is fitted before the topic. */
  examDaysLeft?: number | null;
}

/** Contract default "Exam soon window" (owner can change). */
export const EXAM_SOON_DAYS = 60;

/** One slot per kind group, in screen order. A swap or a rebuild keeps an item in its slot. */
export type PlanSlot = 'review' | 'topic' | 'drill' | 'mock' | 'daily_challenge';
export const PLAN_SLOTS: readonly PlanSlot[] = ['review', 'topic', 'drill', 'mock', 'daily_challenge'];
export function planSlot(kind: PlanItemKind): PlanSlot {
  return kind === 'learn' || kind === 'revise' ? 'topic' : kind;
}

/** The item id for a kind and ref (contract "Item ids, kinds and routes"). */
export function planItemId(kind: PlanItemKind, ref: PlanItemRef): string {
  if (kind === 'learn' || kind === 'revise') return `${kind}:${ref.topicId ?? ''}`;
  if (kind === 'mock') return `mock:${ref.mockId ?? ''}`;
  return kind;
}

export function sumMinutes(items: readonly PlanItem[]): number {
  return items.reduce((n, i) => n + i.minutes, 0);
}

/**
 * The contract's fitting rule, the same as the server's `fit()` (services/plan.py): items in `keep`
 * (done or swapped) are in first and their minutes count; then the review; the topic while time is
 * left (or nothing is in yet), even if it runs over; the drill and the mock only if they fit (the
 * drill before the topic when the exam is near); the daily challenge always. Returns the ids that stay.
 */
export function fitPlanItems(items: readonly PlanItem[], minutes: number, examDaysLeft: number | null | undefined, keep: ReadonlySet<string> = new Set()): Set<string> {
  const stay = new Set(items.filter((i) => keep.has(i.id)).map((i) => i.id));
  const by = new Map(items.map((i) => [planSlot(i.kind), i]));
  let used = items.reduce((n, i) => n + (stay.has(i.id) ? i.minutes : 0), 0);
  const take = (i: PlanItem | undefined, rule: (i: PlanItem) => boolean) => {
    if (!i || stay.has(i.id) || !rule(i)) return;
    stay.add(i.id);
    used += i.minutes;
  };
  take(by.get('review'), () => true);
  const topic = () => take(by.get('topic'), () => used < minutes || stay.size === 0);
  const drill = () => take(by.get('drill'), (i) => used + i.minutes <= minutes);
  if (typeof examDaysLeft === 'number' && examDaysLeft <= EXAM_SOON_DAYS) {
    drill();
    topic();
  } else {
    topic();
    drill();
  }
  take(by.get('mock'), (i) => used + i.minutes <= minutes);
  take(by.get('daily_challenge'), () => true);
  return stay;
}

/** HOME-03 preview: the ids that stay at `minutes`. Done and swapped items always stay. */
export function fittingIds(plan: Plan, minutes: number, doneIds: ReadonlySet<string>): Set<string> {
  const keep = new Set(plan.items.filter((i) => doneIds.has(i.id) || i.swapped).map((i) => i.id));
  return fitPlanItems(plan.items, minutes, plan.exam?.daysLeft, keep);
}

/** Every item the inputs offer, before fitting, in screen order. */
function localCandidates(input: LocalPlanInput): PlanItem[] {
  const out: PlanItem[] = [];
  if (input.reviewsDue > 0) {
    const minutes = Math.max(1, Math.ceil((input.reviewsDue * input.secondsPerCard) / 60));
    out.push({ id: 'review', kind: 'review', minutes, ref: { cards: input.reviewsDue }, route: input.comebackActive ? 'MEM-02' : 'MEM-03' });
  }
  const t = input.newTopic;
  if (t) {
    const kind: PlanItemKind = t.mode === 'quick_revision' ? 'revise' : 'learn';
    out.push({ id: `${kind}:${t.topicId}`, kind, minutes: t.minutes, ref: { topicId: t.topicId, mode: t.mode }, route: kind === 'revise' ? 'LRN-07' : 'LES-01' });
  }
  if (input.drill) out.push({ id: 'drill', kind: 'drill', minutes: input.drill.minutes, ref: { conceptIds: input.drill.conceptIds }, route: 'PRC-03' });
  if (input.mock) out.push({ id: `mock:${input.mock.mockId}`, kind: 'mock', minutes: input.mock.minutes, ref: { mockId: input.mock.mockId }, route: 'MOCK-02' });
  if (input.dailyChallengeOpen) out.push({ id: 'daily_challenge', kind: 'daily_challenge', minutes: 1, ref: {}, route: 'PRC-11' });
  return out;
}

/**
 * A plan from the device's own inputs. `kept` (done or swapped items of the plan it replaces) hold
 * their slots and their minutes count toward the time, as in the server's rebuild.
 */
export function buildLocalPlan(input: LocalPlanInput, kept: readonly PlanItem[] = []): Plan {
  const fit = input.minutes ?? input.goalMinutes;
  const keptBy = new Map(kept.map((i) => [planSlot(i.kind), i]));
  const fresh = new Map(localCandidates(input).map((i) => [planSlot(i.kind), i]));
  const all = PLAN_SLOTS.flatMap((s) => {
    const i = keptBy.get(s) ?? fresh.get(s);
    return i ? [i] : [];
  });
  const stay = fitPlanItems(all, fit, input.examDaysLeft, new Set(kept.map((i) => i.id)));
  const items = all.filter((i) => stay.has(i.id));
  return { day: input.day, goalMinutes: input.goalMinutes, minutes: fit, items, totalMinutes: sumMinutes(items), source: 'local' };
}

/** The first unfinished item: what the hero card follows. */
export function firstOpenItem(plan: Plan, doneIds: ReadonlySet<string>): PlanItem | null {
  return plan.items.find((i) => !doneIds.has(i.id)) ?? null;
}

export function planDone(plan: Plan, doneIds: ReadonlySet<string>): boolean {
  return plan.items.length > 0 && plan.items.every((i) => doneIds.has(i.id));
}

/** The daily goal ring (minutes): separate from the streak (R1). */
export function goalProgress(minutesToday: number, goalMinutes: number): { fraction: number; met: boolean } {
  const fraction = goalMinutes <= 0 ? 1 : Math.min(1, minutesToday / goalMinutes);
  return { fraction, met: fraction >= 1 };
}

/** HOME-02: the countdown shows only when `exam.daysLeft` is a number. */
export function showCountdown(plan: Plan | null): boolean {
  return typeof plan?.exam?.daysLeft === 'number';
}

/** `planTopic` and `planDone` for `selectHero`: the plan's unfinished topic, if any. */
export function planHeroInputs(plan: Plan | null, doneIds: ReadonlySet<string>): Pick<HeroInput, 'planTopic' | 'planDone'> {
  if (!plan) return { planTopic: null, planDone: false };
  const t = plan.items.find((i) => (i.kind === 'learn' || i.kind === 'revise') && i.ref.topicId && !doneIds.has(i.id));
  const planTopic: TopicRef | null =
    t?.ref.topicId ? { topicId: t.ref.topicId, mode: t.ref.mode ?? (t.kind === 'revise' ? 'quick_revision' : 'deep_dive'), minutes: t.minutes } : null;
  return { planTopic, planDone: planDone(plan, doneIds) };
}

// ── Copy and widget ──────────────────────────────────────────────────────────

export type PlanItemCopyKey =
  | 'learn:HOME-02.item_reviews'
  | 'learn:HOME-02.item_learn'
  | 'learn:HOME-02.item_revise'
  | 'learn:HOME-02.item_drill'
  | 'learn:HOME-02.item_mock'
  | 'learn:HOME-02.item_daily_challenge';

export interface PlanItemCopy {
  key: PlanItemCopyKey;
  vars: Record<string, string | number>;
}

/**
 * The HOME-02 title key and its values for an item. The name comes from the server (`name`), else
 * from `nameOf` (local items: the topic, concept or mock name from the device's content).
 * Null when the kind needs a name and there is none.
 */
export function planItemCopy(item: PlanItem, locale: Locale, nameOf?: (item: PlanItem) => string | null): PlanItemCopy | null {
  if (item.kind === 'review') return { key: 'learn:HOME-02.item_reviews', vars: { n: item.ref.cards ?? 0 } };
  if (item.kind === 'daily_challenge') return { key: 'learn:HOME-02.item_daily_challenge', vars: {} };
  const name = item.name?.[locale] ?? nameOf?.(item) ?? null;
  if (!name) return null;
  if (item.kind === 'drill') return { key: 'learn:HOME-02.item_drill', vars: { concept_name: name } };
  if (item.kind === 'mock') return { key: 'learn:HOME-02.item_mock', vars: { mock_title: name } };
  return { key: item.kind === 'learn' ? 'learn:HOME-02.item_learn' : 'learn:HOME-02.item_revise', vars: { topic_title: name } };
}

/** The mobile deep link each item opens (expo-router paths, NTF-10). */
export function planItemDeepLink(item: PlanItem): string {
  const enc = encodeURIComponent;
  switch (item.kind) {
    case 'review':
      // MEM-02 is the comeback; MEM-03 is the review session itself (not the memory hub).
      return item.route === 'MEM-02' ? '/comeback' : '/review';
    case 'learn':
      return `/lesson/${enc(item.ref.topicId ?? '')}`;
    case 'revise':
      return `/lesson/${enc(item.ref.topicId ?? '')}?mode=quick_revision`;
    case 'drill': {
      const count = typeof item.questions === 'number' ? `&count=${item.questions}` : '';
      return `/drill?concepts=${(item.ref.conceptIds ?? []).map(enc).join(',')}&source=plan${count}`;
    }
    case 'mock':
      return `/mock/${enc(item.ref.mockId ?? '')}`;
    case 'daily_challenge':
      return '/challenge';
  }
}

export interface PlanWidgetDeps {
  locale: Locale;
  /** The app's translator for the `learn:HOME-02.item_*` keys. */
  t: (key: PlanItemCopyKey, vars: Record<string, string | number>) => string;
  /** Names for items the server did not name (local plans). */
  nameOf?: (item: PlanItem) => string | null;
  /** The subject colour family of an item; review always uses `memory`. */
  subjectFamily: (item: PlanItem) => string;
}

/**
 * `plan_items` for the widget snapshot (NTF-09, NTF-10): every kind, in plan order. Items with no
 * name to show are left out. `widgetSnapshot` keeps the first 3.
 */
export function planWidgetItems(plan: Plan, deps: PlanWidgetDeps): WidgetPlanItem[] {
  return plan.items.flatMap((item) => {
    const copy = planItemCopy(item, deps.locale, deps.nameOf);
    if (!copy) return [];
    return [{
      title: deps.t(copy.key, copy.vars),
      subject_family: item.kind === 'review' ? 'memory' : deps.subjectFamily(item),
      minutes: item.minutes,
      deep_link: planItemDeepLink(item),
    }];
  });
}

// ── Server wire (snake_case, `GET /v1/plan/today`) ───────────────────────────

/**
 * The wire shape from the contract's JSON example. `kind`, `route` and `mode` are plain strings
 * here so a newer server cannot break the type; `mapServerPlan` drops what it does not know.
 * Fields past the core ones are optional, so a missing key never breaks the mapping.
 */
/** `{ "en": …, "hi": … }`; the server types it as a string map. */
export type NameWire = Record<string, string>;

export interface ServerPlanRefWire {
  topic_id?: string | null;
  concept_ids?: string[] | null;
  mock_id?: string | null;
  cards?: number | null;
  mode?: string | null;
}

export interface ServerPlanItemFieldsWire {
  kind: string;
  minutes: number;
  ref?: ServerPlanRefWire | null;
  route: string;
  subject_id?: string | null;
  subject_name?: NameWire | null;
  name?: NameWire | null;
  questions?: number | null;
  needs_internet?: boolean | null;
}

export interface ServerPlanAlternativeWire extends ServerPlanItemFieldsWire {
  alternative_id: string;
}

export interface ServerPlanItemWire extends ServerPlanItemFieldsWire {
  id: string;
  alternatives?: ServerPlanAlternativeWire[] | null;
  /** The student swapped this item in today: a rebuild keeps it in its slot. */
  swapped?: boolean | null;
}

export interface ServerPlanWire {
  day: string;
  source?: string;
  goal_minutes: number;
  minutes?: number | null;
  total_minutes: number;
  generated_at?: string | null;
  exam?: { exam_profile_id: string; exam_name: NameWire; days_left?: number | null } | null;
  items: ServerPlanItemWire[];
  done_ids?: string[] | null;
  time_options?: number[] | null;
  rest_day?: boolean | null;
  comeback_active?: boolean | null;
}

/**
 * `POST /v1/plan/today/changes` body: one change. `day` is the plan's local day; the server answers
 * 409 `plan_day_mismatch` when it is not today there (the store fills it in).
 */
export type PlanChangeWire =
  | { kind: 'time'; minutes: number; day?: string | null }
  | { kind: 'swap'; item_id: string; alternative_id: string; day?: string | null };

const KINDS: readonly string[] = ['review', 'learn', 'revise', 'drill', 'mock', 'daily_challenge'] satisfies readonly PlanItemKind[];
const ROUTES: readonly string[] = ['MEM-02', 'MEM-03', 'LES-01', 'LRN-07', 'PRC-03', 'MOCK-02', 'PRC-11'] satisfies readonly PlanRoute[];
const isKind = (k: string): k is PlanItemKind => KINDS.includes(k);
const isRoute = (r: string): r is PlanRoute => ROUTES.includes(r);

function mapRef(ref: ServerPlanRefWire | null | undefined): PlanItemRef {
  const out: PlanItemRef = {};
  if (!ref) return out;
  if (ref.topic_id != null) out.topicId = ref.topic_id;
  if (ref.concept_ids != null) out.conceptIds = [...ref.concept_ids];
  if (ref.mock_id != null) out.mockId = ref.mock_id;
  if (ref.cards != null) out.cards = ref.cards;
  if (ref.mode === 'deep_dive' || ref.mode === 'quick_revision') out.mode = ref.mode;
  return out;
}

/** A missing language falls back to the other one. */
function mapName(n: NameWire | null | undefined): LocalizedName | null {
  const en = n?.en ?? n?.hi;
  const hi = n?.hi ?? n?.en;
  return en !== undefined && hi !== undefined ? { en, hi } : null;
}

function mapFields(w: ServerPlanItemFieldsWire): Omit<PlanAlternative, 'alternativeId'> | null {
  if (!isKind(w.kind) || !isRoute(w.route)) return null;
  return {
    kind: w.kind,
    minutes: w.minutes,
    ref: mapRef(w.ref),
    route: w.route,
    subjectId: w.subject_id ?? null,
    subjectName: mapName(w.subject_name),
    name: mapName(w.name),
    questions: w.questions ?? null,
    needsInternet: w.needs_internet ?? false,
  };
}

/** Wire to app-core (contract "Mapping to app-core"). Items of an unknown kind or route are dropped. */
export function mapServerPlan(wire: ServerPlanWire): Plan {
  const items = wire.items.flatMap((w): PlanItem[] => {
    const f = mapFields(w);
    if (!f) return [];
    const alternatives = (w.alternatives ?? []).flatMap((a): PlanAlternative[] => {
      const af = mapFields(a);
      return af ? [{ alternativeId: a.alternative_id, ...af }] : [];
    });
    return [{ id: w.id, ...f, alternatives, ...(w.swapped ? { swapped: true } : {}) }];
  });
  return {
    day: wire.day,
    source: 'server',
    goalMinutes: wire.goal_minutes,
    minutes: wire.minutes ?? wire.goal_minutes,
    items,
    totalMinutes: wire.total_minutes,
    exam: wire.exam
      ? { examProfileId: wire.exam.exam_profile_id, examName: mapName(wire.exam.exam_name) ?? { en: '', hi: '' }, daysLeft: wire.exam.days_left ?? null }
      : null,
    doneIds: [...(wire.done_ids ?? [])],
    ...(wire.time_options ? { timeOptions: [...wire.time_options] } : {}),
    restDay: wire.rest_day ?? false,
    comebackActive: wire.comeback_active ?? false,
    ...(wire.generated_at ? { generatedAt: wire.generated_at } : {}),
  };
}

/** A swap choice turned into a plan item, with the item id from the contract table. */
export function alternativeToItem(alt: PlanAlternative): PlanItem {
  const { alternativeId: _, ...fields } = alt;
  return { ...fields, id: planItemId(alt.kind, alt.ref), alternatives: [], swapped: true };
}
