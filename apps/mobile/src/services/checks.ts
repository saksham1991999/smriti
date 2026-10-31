import { chapterResetPayload, endOfLocalDay, lessonProgressKey, memoryConfigFromFlags, optimisticTestOutDay, placementCheckedPayload, queueCardsForConcepts, SrsScheduler, topicTestedOutPayload, topicTestOutUndonePayload, type CardsIndexRow, type Json, type TopicStatusRow } from '@smriti/app-core';
import type { TypedBundle } from '@smriti/content-schema/runtime';
import { evaluatePlacement, evaluateTestOut, planCheck, selectPlacement, selectTestOut, type CheckQuestion, type LessonConfig, type LessonPlan, type LessonState, type PlacementResult, type TestOutResult } from '@smriti/lesson-core';

import type { ChapterView, SubjectView, TopicView } from '../content/repo';
import type { SmritiApp } from './app';
import { lessonConfigFrom } from './lessons';

/**
 * Test out (learn §6.4; LRN-06, LES-12, LES-13): a hint-free check from the practice bundles on
 * the device that can only mark topics learned, never failed. The selection and the pass rule are
 * lesson-core's (`selectTestOut`, `evaluateTestOut`); this file gathers inputs and saves marks.
 */

export interface PreparedCheck {
  plan: LessonPlan;
  /** The practice bundles merged, so the player finds every question's maths and pictures. */
  bundle: TypedBundle;
  config: LessonConfig;
  subject: string | undefined;
  chapter: ChapterView;
  /** The topics this check covers, in chapter order (one for "Mark as learned"). */
  topics: TopicView[];
  /** Topics with questions in this check; the rest show "Not in this check" on LES-13. */
  checked: Set<string>;
}

/** Questions per topic: the flag when the owner has set it, else every checkable one on the device. */
function perTopic(app: SmritiApp): number {
  return app.flags.get('learn.test_out_questions_per_topic') ?? Number.POSITIVE_INFINITY;
}

function practiceBundles(app: SmritiApp, topics: TopicView[]): TypedBundle[] {
  const locale = app.ui.getState().locale;
  const exam = app.examProfileId();
  return topics.map((t) => app.deps.content.load(locale, t.id, 'practice', exam)?.bundle).filter((b): b is TypedBundle => Boolean(b));
}

export function testOutQuestions(app: SmritiApp, chapter: ChapterView, topicId?: string): CheckQuestion[] {
  const topics = topicId ? chapter.topics.filter((t) => t.id === topicId) : chapter.topics;
  return selectTestOut(practiceBundles(app, topics), perTopic(app));
}

/** How many answers a check asks for: a paragraph question counts each of its parts (as the plan does). */
export function checkItemCount(questions: CheckQuestion[]): number {
  return questions.reduce((n, q) => n + (q.question.type === 'paragraph' ? q.question.children.length : 1), 0);
}

/**
 * "About {minutes} min" for LRN-06, only when every question has an `ideal_time_s` from content
 * (never a guessed per-question time).
 */
export function checkMinutes(questions: CheckQuestion[]): number | null {
  if (!questions.length) return null;
  let seconds = 0;
  for (const q of questions) {
    const s = (q.question as { ideal_time_s?: number }).ideal_time_s;
    if (typeof s !== 'number') return null;
    seconds += s;
  }
  return Math.max(1, Math.round(seconds / 60));
}

function mergeBundles(bundles: TypedBundle[]): TypedBundle {
  const [first, ...rest] = bundles as [TypedBundle, ...TypedBundle[]];
  const out: TypedBundle = { ...first, math: { ...first.math }, media: { ...first.media }, questions: { ...first.questions } };
  for (const b of rest) {
    Object.assign(out.math, b.math);
    Object.assign(out.media, b.media);
    Object.assign(out.questions, b.questions);
  }
  return out;
}

/** LES-12 for a chapter, or for one topic ("Mark as learned"). Null when there is nothing to ask. */
export function prepareTestOut(app: SmritiApp, chapterId: string, topicId?: string): PreparedCheck | null {
  const locale = app.ui.getState().locale;
  const exam = app.examProfileId();
  const subject = app.deps.content.subjects(locale, exam).find((s) => s.chapters.some((c) => c.id === chapterId));
  const chapter = subject?.chapters.find((c) => c.id === chapterId);
  if (!subject || !chapter) return null;
  const topics = topicId ? chapter.topics.filter((t) => t.id === topicId) : chapter.topics;
  const bundles = practiceBundles(app, topics);
  const questions = selectTestOut(bundles, perTopic(app));
  if (!questions.length || !bundles.length) return null;
  const scopeId = topicId ?? chapterId;
  const plan = planCheck(questions, { scopeId, bundleVersion: bundles.length === 1 ? (app.deps.content.manifest(locale, exam).topics[scopeId]?.bundles.practice?.hash ?? '') : `check:${scopeId}`, locale });
  return {
    plan,
    bundle: mergeBundles(bundles),
    config: lessonConfigFrom(app),
    subject: subject.colorFamily,
    chapter,
    topics,
    checked: new Set(questions.map((q) => q.topicId)),
  };
}

export interface PreparedPlacement {
  plan: LessonPlan;
  bundle: TypedBundle;
  config: LessonConfig;
  subject: SubjectView;
  chapters: ChapterView[];
}

/** The available placement questions follow the manifest's chapter and topic order. */
export function preparePlacement(app: SmritiApp, subjectId: string): PreparedPlacement | null {
  const locale = app.ui.getState().locale;
  const subject = app.deps.content.subjects(locale, app.examProfileId()).find((s) => s.id === subjectId);
  if (!subject) return null;
  const bundles = practiceBundles(app, subject.chapters.flatMap((c) => c.topics));
  const questions = selectPlacement(bundles, Math.min(100, app.flags.get('learn.find_level_questions')));
  if (!questions.length) return null;
  const chapters = subject.chapters.filter((c) => questions.some((q) => q.chapterId === c.id));
  return {
    plan: planCheck(questions, { scopeId: subject.id, bundleVersion: `placement:${subject.id}`, locale }),
    bundle: mergeBundles(bundles), config: lessonConfigFrom(app), subject, chapters,
  };
}

export const placementResultKey = (subjectId: string) => `placement.result:${subjectId}`;

export interface PlacementOutcome {
  result: PlacementResult;
  correct: number;
  total: number;
  xp: number;
}

export function suggestedPlacementChapter(prepared: PreparedPlacement, result: PlacementResult): ChapterView | null {
  if (result.suggestedChapter) return prepared.subject.chapters.find((c) => c.id === result.suggestedChapter) ?? null;
  const last = prepared.chapters.at(-1);
  const index = prepared.subject.chapters.findIndex((c) => c.id === last?.id);
  return prepared.subject.chapters[index + 1] ?? last ?? null;
}

/** Save replacement marks and review requests with their outbox events in one transaction. */
export async function savePlacement(app: SmritiApp, prepared: PreparedPlacement, state: LessonState): Promise<PlacementOutcome> {
  const result = evaluatePlacement(state, (id) => prepared.subject.chapters.find((c) => c.id === id)?.topics[0]?.id ?? null);
  const outcome = { result, correct: prepared.plan.cards.filter((c) => state.outcomes[c.key]?.correct).length, total: prepared.plan.cards.length, xp: state.xp };
  if (result.unfinished) return outcome;

  const now = app.now();
  const timestamp = new Date(now).toISOString();
  const keep = new Set(result.premarkTopics);
  const topics = prepared.subject.chapters.flatMap((c) => c.topics);
  const config = memoryConfigFromFlags(app.flags);
  const scheduler = new SrsScheduler(config.scheduler);
  await app.record('placement_checked', placementCheckedPayload(app.newId(), prepared.subject.id, result.premarkTopics), async (tx) => {
    const concepts = new Set<string>();
    const index: CardsIndexRow[] = [];
    for (const topic of topics) {
      const previous = await tx.topic_status.get(topic.id);
      if (previous?.status === 'learned' && previous.learned_via === 'placement' && !keep.has(topic.id)) {
        await tx.topic_status.put({ topic_id: topic.id, status: 'not_started', learned_via: null, percent: 0, updated_at: timestamp });
      } else if (keep.has(topic.id) && (!previous || previous.status === 'not_started' || (previous.status === 'learned' && previous.learned_via === 'placement'))) {
        if (!previous || previous.status === 'not_started') await tx.topic_status.put({ topic_id: topic.id, status: 'learned', learned_via: 'placement', percent: 100, updated_at: timestamp });
        for (const id of Object.keys(topic.depth)) concepts.add(id);
        const lesson = app.deps.content.load(app.ui.getState().locale, topic.id, 'deep_dive', app.examProfileId())?.bundle;
        for (const card of lesson?.cards ?? []) {
          if (!['formula', 'memory_hook', 'question', 'summary', 'worked_example', 'derivation', 'common_traps'].includes(card.type) || !card.concepts.length) continue;
          index.push({ card_id: card.id, bundle_id: lesson!.id, topic_id: topic.id, concept_ids: card.concepts, kind: card.type });
        }
      }
    }
    await tx.cards_index.putMany(index);
    const ids = [...concepts];
    for (let i = 0; i < ids.length; i += 200) {
      const cards = await tx.srs_cards.all();
      const queued = queueCardsForConcepts({
        conceptIds: ids.slice(i, i + 200), source: 'lesson', cards, index,
        now, timeZone: app.deps.timeZone(), scheduler, targetRetention: 0.9,
        maxNew: config.queueFromPracticeMax,
        todayQueued: cards.filter((c) => !c.suspended && Date.parse(c.due_at) < endOfLocalDay(app.today(), app.deps.timeZone())).length,
        dailyReviewCap: config.queue.dailyReviewCap,
      });
      await tx.srs_cards.putMany([...queued.started, ...queued.pulledForward]);
      await app.outbox.record(tx, 'cards_queued', queued.event);
    }
    await tx.session_state.put({ key: placementResultKey(prepared.subject.id), data: { suggestedChapter: suggestedPlacementChapter(prepared, result)?.id ?? null }, updated_at: timestamp });
  });
  app.track('check_completed', { kind: 'placement', subject_id: prepared.subject.id, correct: outcome.correct, total: outcome.total, topics_passed: String(result.premarkTopics.length) });
  return outcome;
}

/** One topic this check marked, with the row it replaced, so "Undo this" restores it exactly. */
export interface TestOutMark {
  topicId: string;
  previous: TopicStatusRow | null;
}

export interface TestOutOutcome {
  checkId: string;
  result: TestOutResult;
  correct: number;
  total: number;
  /** XP as lesson-core counted it during the check (the server recomputes it from the same events). */
  xp: number;
  /** Topics newly marked learned by this check (already-learned ones are left as they were). */
  marks: TestOutMark[];
}

/**
 * Marks the passed topics learned (`learned_via: test_out`) on the device. A topic that is already
 * learned keeps its row. The event and local marks are saved in one transaction.
 */
export async function saveTestOut(app: SmritiApp, prepared: PreparedCheck, state: LessonState): Promise<TestOutOutcome> {
  const result = evaluateTestOut(state);
  const outcomes = prepared.plan.cards.map((c) => state.outcomes[c.key]);
  const correct = outcomes.filter((o) => o?.correct === true).length;
  const total = prepared.plan.cards.length;
  const checkId = app.newId();
  const marks: TestOutMark[] = [];
  if (!result.unfinished && result.passed.length) {
    const now = new Date(app.now()).toISOString();
    const current = app.store.getState();
    const optimistic = optimisticTestOutDay(current.streak, current.plant);
    await app.record('topic_tested_out', topicTestedOutPayload(checkId, prepared.chapter.id, result.passed), async (tx) => {
      for (const topicId of result.passed) {
        const previous = (await tx.topic_status.get(topicId)) ?? null;
        if (previous?.status === 'learned') continue;
        await tx.topic_status.put({ topic_id: topicId, status: 'learned', learned_via: 'test_out', percent: 100, updated_at: now });
        marks.push({ topicId, previous });
      }
      if (optimistic) {
        await tx.profile_snapshot.put({ key: 'streak', data: optimistic.streak as unknown as Json, updated_at: now });
        if (optimistic.plant) await tx.profile_snapshot.put({ key: 'plant', data: optimistic.plant as unknown as Json, updated_at: now });
      }
    });
    if (optimistic) app.store.setState({ streak: optimistic.streak, ...(optimistic.plant ? { plant: optimistic.plant } : {}) });
  }
  if (!result.unfinished) {
    for (const m of marks) app.track('topic_learned', { topic_id: m.topicId, learned_via: 'test_out' });
    app.track('check_completed', { kind: 'test_out', subject_id: prepared.chapter.subjectId, correct, total, topics_passed: String(result.passed.length) });
  }
  return { checkId, result, correct, total, xp: state.xp, marks };
}

/** LES-13 "Undo this": clears only the marks this check made. */
export async function undoTestOut(app: SmritiApp, checkId: string, marks: TestOutMark[]): Promise<void> {
  if (!marks.length) return;
  await app.record('topic_test_out_undone', topicTestOutUndonePayload(checkId, marks), async (tx) => {
    for (const m of marks) {
      const current = await tx.topic_status.get(m.topicId);
      if (current?.status !== 'learned' || current.learned_via !== 'test_out') continue;
      if (m.previous) await tx.topic_status.put(m.previous);
      else await tx.topic_status.delete(m.topicId);
    }
  });
}

/**
 * LRN-02 "Reset chapter progress": topics go back to not started, including ones learned by Test
 * out or Find my level. Review cards, XP and the streak stay.
 */
export async function resetChapter(app: SmritiApp, chapter: ChapterView): Promise<void> {
  const ids = new Set(chapter.topics.map((t) => t.id));
  await app.record('chapter_reset', chapterResetPayload(chapter.id), async (tx) => {
    const progress = await tx.lesson_progress.all();
    for (const id of ids) await tx.topic_status.delete(id);
    for (const p of progress) if (ids.has(p.topic_id)) await tx.lesson_progress.delete(lessonProgressKey(p.topic_id, p.mode));
  });
  app.track('chapter_progress_reset', { chapter_id: chapter.id });
}

/** LRN-06's default (flow §6.4): Test out while most topics are not learned yet, Practise after. */
export function defaultChapterChoice(learned: number, total: number): 'test_out' | 'practise' {
  return total > 0 && learned * 2 > total ? 'practise' : 'test_out';
}
