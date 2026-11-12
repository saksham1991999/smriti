import { planItemCopy, planItemDeepLink, planSlot, EXAM_SOON_DAYS, type Plan, type PlanItem } from '@smriti/app-core';
import type { MessageKey } from '@smriti/i18n';

import type { SmritiApp } from '../../services/app';

/**
 * What HOME-02, HOME-03, the Home plan row and the widget show for a plan item, from the device's
 * content when the server did not send names (local plans).
 */

/** Topic, concept or mock names for items without a server `name`. */
export function nameOf(app: SmritiApp): (item: PlanItem) => string | null {
  const locale = app.ui.getState().locale;
  const exam = app.examProfileId();
  return (item) => {
    if (item.ref.topicId) return app.deps.content.topic(locale, item.ref.topicId, exam)?.name ?? null;
    const concept = item.ref.conceptIds?.[0];
    if (concept) return app.conceptName(concept);
    // Mock titles only come from the server (local plans have no mock).
    return null;
  };
}

/** The HOME-02 title: the item copy key with its name, or the raw id when no name is on the device. */
export function itemTitle(app: SmritiApp, item: PlanItem): string {
  const locale = app.ui.getState().locale;
  const copy = planItemCopy(item, locale, nameOf(app)) ?? planItemCopy(item, locale, () => item.ref.topicId ?? item.ref.conceptIds?.[0] ?? item.ref.mockId ?? item.id);
  return copy ? app.t(copy.key as MessageKey, copy.vars) : item.id;
}

/** The topic id a learn, revise or drill item belongs to (for its subject). */
function topicOf(app: SmritiApp, item: PlanItem): string | null {
  if (item.ref.topicId) return item.ref.topicId;
  const concept = item.ref.conceptIds?.[0];
  if (!concept) return null;
  const topics = app.deps.content.topics(app.ui.getState().locale, app.examProfileId());
  return topics.filter((t) => concept === t.id || concept.startsWith(`${t.id}.`)).sort((a, b) => b.id.length - a.id.length)[0]?.id ?? null;
}

/** Subject name and colour family: the server's, else the device content's. */
export function subjectOfItem(app: SmritiApp, item: PlanItem): { name: string | null; family: string } {
  const locale = app.ui.getState().locale;
  const exam = app.examProfileId();
  const subjects = app.deps.content.subjects(locale, exam);
  const byId = item.subjectId ? subjects.find((s) => s.id === item.subjectId) : undefined;
  const topic = topicOf(app, item);
  const local = byId ?? (topic ? app.deps.content.subjectOf(locale, topic, exam) : null);
  return { name: item.subjectName?.[locale] ?? local?.name ?? null, family: local?.colorFamily ?? 'default' };
}

/** "{minutes} min · {subject_name}", or "{minutes} min" for review, challenge and multi-subject mocks. */
export function itemMeta(app: SmritiApp, item: PlanItem): string {
  const subject = subjectOfItem(app, item).name;
  return subject ? app.t('learn:HOME-02.meta', { minutes: item.minutes, subject_name: subject }) : app.t('learn:HOME-02.meta.1', { minutes: item.minutes });
}

/**
 * The expo-router path an item opens (learn flow §8 routes). app-core's `planItemDeepLink` gives
 * the paths; the review item opens the MEM-03 session itself (`/review`) rather than MEM-01.
 */
export function itemHref(item: PlanItem): string {
  if (item.kind === 'review' && item.route === 'MEM-03') return '/review';
  return planItemDeepLink(item);
}

/** HOME-02 "Needs internet": mock, challenge and drill always; lessons when the bundle is not here. */
export function needsInternet(app: SmritiApp, item: PlanItem): boolean {
  if (item.needsInternet || item.kind === 'drill' || item.kind === 'mock' || item.kind === 'daily_challenge') return true;
  if ((item.kind === 'learn' || item.kind === 'revise') && item.ref.topicId) {
    const mode = item.kind === 'revise' ? 'quick_revision' : 'deep_dive';
    return !app.deps.content.available(app.ui.getState().locale, item.ref.topicId, mode, app.examProfileId());
  }
  return false;
}

/**
 * HOME-03 preview: the ids that still fit when the student picks `minutes`, by the contract's
 * fitting rule (review, topic, drill, mock, daily challenge; drill first when the exam is near).
 * Done and swapped items always stay. The server's rebuild may also add new items; those show
 * after [Update plan].
 */
export function fittingIds(plan: Plan, minutes: number, doneIds: ReadonlySet<string>): Set<string> {
  const keep = new Set(plan.items.filter((i) => doneIds.has(i.id) || i.swapped).map((i) => i.id));
  const by = new Map(plan.items.map((i) => [planSlot(i.kind), i]));
  let used = [...keep].reduce((n, id) => n + (plan.items.find((i) => i.id === id)?.minutes ?? 0), 0);
  const fits = (i: PlanItem | undefined, rule: (i: PlanItem) => boolean) => {
    if (!i || keep.has(i.id) || !rule(i)) return;
    keep.add(i.id);
    used += i.minutes;
  };
  fits(by.get('review'), () => true);
  const topic = () => fits(by.get('topic'), () => used < minutes || keep.size === 0);
  const drill = () => fits(by.get('drill'), (i) => used + i.minutes <= minutes);
  const soon = typeof plan.exam?.daysLeft === 'number' && plan.exam.daysLeft <= EXAM_SOON_DAYS;
  if (soon) {
    drill();
    topic();
  } else {
    topic();
    drill();
  }
  fits(by.get('mock'), (i) => used + i.minutes <= minutes);
  fits(by.get('daily_challenge'), () => true);
  return keep;
}
