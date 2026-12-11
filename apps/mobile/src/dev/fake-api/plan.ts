import type { components } from '@smriti/api-client';
import { addDays, localDate, zonedInstant, type HttpResponse, type PlanChangeWire, type ServerPlanWire, type WireEvent } from '@smriti/app-core';

import { CATALOGUE_SNAPSHOT } from '../../content/catalogue';
import { ContentRepo } from '../../content/repo';
import { seedPacks } from '../../seed/generated';
import type { FeatureContext, FeatureModule, FeatureRequest } from './features';
import type { FakeUser } from './server';
import { json } from './http';

type TodayPlan = components['schemas']['TodayPlan'];
type WireItem = components['schemas']['PlanItem'];
type WireAlternative = components['schemas']['PlanAlternative'];
type Fields = Omit<WireAlternative, 'alternative_id'>;
type Stored = Omit<WireItem, 'alternatives'>;

interface Row {
  minutes: number | null;
  items: Stored[];
  done: string[];
  generatedAt: string;
}

const SLOTS = ['review', 'topic', 'drill', 'mock', 'daily_challenge'] as const;
const slotOf = (kind: string) => (kind === 'learn' || kind === 'revise' ? 'topic' : kind);
/** The item id an alternative gets after a swap (contract "Item ids, kinds and routes"). */
const itemIdOf = (alternativeId: string) => (alternativeId.startsWith('drill:') ? 'drill' : alternativeId);
const problem = (status: number, code: string, extra: Record<string, unknown> = {}) => json(status, { type: code, title: code, status, code, trace_id: null, ...extra });

/**
 * FAKE API, dev and test only (see ./server.ts): `GET /v1/plan/today` and
 * `POST /v1/plan/today/changes` in the exact wire shape of docs/contracts/plan.md, typed against the
 * generated `TodayPlan` and app-core's `ServerPlanWire` so drift fails the typecheck.
 *
 * Items come only from real data: the user's due cards (`review`), the seed pack's exam path
 * (`learn` / `revise`, with the next topics as alternatives), and what a test puts in `extra`
 * (drill, mock, daily challenge: the fake has no weak spots, mocks or challenges of its own).
 * One row per user per day; done ids only grow; changes are idempotent.
 */
export class PlanFake implements FeatureModule {
  readonly rows = new Map<string, Row>();
  /** Test hook: `items: []` (nothing to plan from). */
  empty = false;
  /** Test hook: drill, mock or daily challenge items, fitted into their slots like the server's. */
  extra: WireItem[] = [];
  /** Test hook: days to the exam (the fake keeps no exam date, so the default is no countdown). */
  daysLeft: number | null = null;
  private readonly repo = new ContentRepo(seedPacks);

  constructor(private readonly ctx: FeatureContext) {}

  route(req: FeatureRequest): HttpResponse | null {
    const today = req.path === '/v1/plan/today' && req.method === 'GET';
    const change = req.path === '/v1/plan/today/changes' && req.method === 'POST';
    if (!today && !change) return null;
    const state = this.ctx.state(req.user);
    if (state.profile?.age_band === 'u10') return problem(403, 'plan_not_for_age');
    const tz = state.profile?.timezone ?? 'Asia/Kolkata';
    const day = localDate(this.ctx.clock(), tz);
    const key = `${req.user.id}|${day}`;
    let row = this.rows.get(key);
    if (!row) {
      row = { minutes: null, items: [], done: [], generatedAt: new Date(this.ctx.clock()).toISOString() };
      row.items = this.fit(req.user, day, this.goal(req.user), []);
      this.rows.set(key, row);
    }
    if (change) {
      const c = req.body as unknown as PlanChangeWire;
      // A change made on another day changes nothing (contract v1.1 `day`).
      if (c.day && c.day !== day) return problem(409, 'plan_day_mismatch', { day });
      const err = c.kind === 'time' ? this.time(req.user, day, row, c.minutes) : c.kind === 'swap' ? this.swap(req.user, day, row, c.item_id, c.alternative_id) : problem(422, 'validation_error', { errors: [] });
      if (err) return err;
    }
    return json(200, this.answer(req.user, day, row));
  }

  private goal(user: FakeUser): number {
    return this.ctx.state(user).profile?.daily_goal_minutes ?? 10;
  }

  private options(): number[] {
    const f = this.ctx.flags()['plan.time_options'];
    return Array.isArray(f) ? (f as number[]) : [5, 10, 20, 30];
  }

  private time(user: FakeUser, day: string, row: Row, minutes: number): HttpResponse | null {
    if (!this.options().includes(minutes)) return problem(422, 'invalid_minutes', { time_options: this.options() });
    const done = new Set(this.doneIds(user, day, row));
    row.minutes = minutes;
    // Rebuild: done and swapped items keep their slots; the rest are fitted again.
    row.items = this.fit(user, day, minutes, row.items.filter((i) => i.swapped || done.has(i.id)));
    row.generatedAt = new Date(this.ctx.clock()).toISOString();
    return null;
  }

  private swap(user: FakeUser, day: string, row: Row, itemId: string, alternativeId: string): HttpResponse | null {
    const at = row.items.findIndex((i) => i.id === itemId);
    if (at < 0) return row.items.some((i) => i.swapped && i.id === itemIdOf(alternativeId)) ? null : problem(404, 'unknown_item');
    if (this.doneIds(user, day, row).includes(itemId)) return problem(409, 'item_done');
    const alt = this.alternatives(user, day, row, row.items[at]!).find((a) => a.alternative_id === alternativeId);
    if (!alt) return problem(422, 'unknown_alternative');
    const { alternative_id: _, ...fields } = alt;
    row.items[at] = { ...fields, id: itemIdOf(alternativeId), swapped: true };
    return null;
  }

  private answer(user: FakeUser, day: string, row: Row): TodayPlan {
    const state = this.ctx.state(user);
    const exam = state.profile?.exam_profile_ids[0] ?? null;
    const name = CATALOGUE_SNAPSHOT.find((e) => e.exam_profile_id === exam)?.name;
    const done = this.doneIds(user, day, row);
    const items: WireItem[] = this.empty
      ? []
      : row.items.map((i) => ({ ...i, alternatives: done.includes(i.id) ? [] : this.alternatives(user, day, row, i) }));
    const plan: TodayPlan = {
      day,
      source: 'server',
      goal_minutes: this.goal(user),
      minutes: row.minutes ?? this.goal(user),
      total_minutes: items.reduce((n, i) => n + i.minutes, 0),
      generated_at: row.generatedAt,
      exam: exam && name ? { exam_profile_id: exam, exam_name: { ...name }, days_left: this.daysLeft } : null,
      items,
      done_ids: this.empty ? [] : done,
      time_options: this.options(),
      rest_day: false,
      comeback_active: false,
    };
    const wire: ServerPlanWire = plan; // app-core's wire type must accept the generated one.
    return wire as TodayPlan;
  }

  /** Done ids from the user's own events for the day (contract "Done tracking"); they only grow. */
  private doneIds(user: FakeUser, day: string, row: Row): string[] {
    const tz = this.ctx.state(user).profile?.timezone ?? 'Asia/Kolkata';
    const today = user.events.filter((e) => localDate(e.occurred_at, tz) === day);
    const lessons = new Set(
      today
        .filter((e) => e.type === 'lesson_completed' && (e as WireEvent<'lesson_completed'>).payload.mode !== 'quick_check')
        .map((e) => (e as WireEvent<'lesson_completed'>).payload.topic_id),
    );
    const rated = today.filter((e) => e.type === 'review_rated' && e.occurred_at >= row.generatedAt).length;
    for (const i of row.items) {
      const hit = i.kind === 'review' ? rated >= (i.ref.cards ?? 0) : (i.kind === 'learn' || i.kind === 'revise') && i.ref.topic_id ? lessons.has(i.ref.topic_id) : false;
      if (hit && !row.done.includes(i.id)) row.done.push(i.id);
    }
    return [...row.done];
  }

  /** Same slot only: the next topics for the topic item, the test's own for the extras. */
  private alternatives(user: FakeUser, day: string, row: Row, item: Stored): WireAlternative[] {
    const max = Number(this.ctx.flags()['plan.swap_alternatives_max'] ?? 3);
    if (slotOf(item.kind) === 'topic') {
      const taken = new Set(row.items.map((i) => i.ref.topic_id));
      return this.topics(user, day)
        .filter((t) => !taken.has(t.ref.topic_id))
        .slice(0, max)
        .map((t) => ({ ...t, alternative_id: `${t.kind}:${t.ref.topic_id}` }));
    }
    return (this.extra.find((e) => e.id === item.id)?.alternatives ?? []).slice(0, max);
  }

  /** The exam path's open topics, in order: Deep Dive when the student may open it, else Quick Revision. */
  private topics(user: FakeUser, _day: string): Fields[] {
    const state = this.ctx.state(user);
    const exam = state.profile?.exam_profile_ids[0] ?? null;
    if (!exam) return [];
    const learned = new Set((state.topic_progress ?? []).filter((p) => p.status === 'learned').map((p) => p.topic_id));
    const pro = state.entitlement?.plan === 'pro';
    return this.repo.topics('en', exam).flatMap((t): Fields[] => {
      if (learned.has(t.id)) return [];
      const mode = t.hasDeepDive && (t.freeDeepDive || pro) ? 'deep_dive' : t.hasQuickRevision ? 'quick_revision' : null;
      if (!mode) return [];
      const hi = this.repo.topic('hi', t.id, exam);
      const subject = { en: this.repo.subjectOf('en', t.id, exam), hi: this.repo.subjectOf('hi', t.id, exam) };
      return [{
        kind: mode === 'deep_dive' ? 'learn' : 'revise',
        minutes: Math.max(1, Math.round(t.minutes ?? 5)),
        ref: { topic_id: t.id, mode },
        route: mode === 'deep_dive' ? 'LES-01' : 'LRN-07',
        subject_id: subject.en?.id ?? null,
        subject_name: subject.en ? { en: subject.en.name, hi: subject.hi?.name ?? subject.en.name } : null,
        name: { en: t.name, hi: hi?.name ?? t.name },
        questions: null,
        needs_internet: false,
      }];
    });
  }

  /** The contract's fitting rule over the candidates; `kept` items stay in their slots and count. */
  private fit(user: FakeUser, day: string, minutes: number, kept: Stored[]): Stored[] {
    const state = this.ctx.state(user);
    const slots = new Map<string, Stored>(kept.map((i) => [slotOf(i.kind), i]));
    let used = kept.reduce((n, i) => n + i.minutes, 0);
    const add = (item: Stored | undefined, rule: (i: Stored) => boolean) => {
      if (!item || slots.has(slotOf(item.kind)) || !rule(item)) return;
      slots.set(slotOf(item.kind), item);
      used += item.minutes;
    };
    const end = new Date(zonedInstant(addDays(day, 1), 0, state.profile?.timezone ?? 'Asia/Kolkata')).toISOString();
    const cards = state.srs?.cards.filter((c) => c.state !== 0 && c.due < end).length ?? 0;
    if (cards > 0) {
      add({ id: 'review', kind: 'review', minutes: Math.max(1, Math.ceil((cards * 10) / 60)), ref: { cards }, route: 'MEM-03', subject_id: null, subject_name: null, name: null, questions: null, needs_internet: false, swapped: false }, () => true);
    }
    const topic = this.topics(user, day)[0];
    const extra = (kind: string) => this.extra.find((e) => e.kind === kind);
    const strip = (e: WireItem | undefined): Stored | undefined => (e ? (({ alternatives: _, ...i }) => i)(e) : undefined);
    const soon = this.daysLeft !== null && this.daysLeft <= 60;
    const addTopic = () => add(topic ? { ...topic, id: `${topic.kind}:${topic.ref.topic_id}`, swapped: false } : undefined, () => used < minutes || slots.size === 0);
    const addDrill = () => add(strip(extra('drill')), (i) => used + i.minutes <= minutes);
    if (soon) {
      addDrill();
      addTopic();
    } else {
      addTopic();
      addDrill();
    }
    add(strip(extra('mock')), (i) => used + i.minutes <= minutes);
    add(strip(extra('daily_challenge')), () => true);
    return SLOTS.flatMap((s) => (slots.get(s) ? [slots.get(s)!] : []));
  }
}
