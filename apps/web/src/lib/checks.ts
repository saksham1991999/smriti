import { useQueries, useQuery } from "@tanstack/react-query";
import {
  chapterResetPayload, endOfLocalDay, lessonProgressKey, localDate, memoryConfigFromFlags, optimisticTestOutDay, placementCheckedPayload, queueCardsForConcepts,
  topicTestedOutPayload, topicTestOutUndonePayload, type CardsIndexRow, type Json, type TopicStatusRow,
} from "@smriti/app-core";
import type { BundleEntry, Manifest, TypedBundle } from "@smriti/content-schema";
import {
  evaluatePlacement, evaluateTestOut, planCheck, selectPlacement, selectTestOut,
  type LessonPlan, type LessonState, type PlacementResult, type TestOutResult,
} from "@smriti/lesson-core";
import type { Services } from "../boot/services";
import { useServices } from "../boot/context";
import { timeZone } from "../platform/web";
import { useCatalog, type CatalogChapter, type CatalogSubject, type LoadedManifest } from "./content";

export type CheckKind = "placement" | "test-out";
export const placementResultKey = (subjectId: string) => `placement.result:${subjectId}`;
export const placementDismissKey = (subjectId: string) => `placement.dismissed:${subjectId}`;
export const PLACEMENT_PLAN_KEY = "placement.plan_chapter";

export interface PreparedCheck {
  kind: CheckKind;
  subject: CatalogSubject;
  chapters: CatalogChapter[];
  plan: LessonPlan;
  bundle: TypedBundle;
  baseUrl: string;
  manifest: Manifest;
  reviewBundles: TypedBundle[];
  topicId?: string;
}

async function loadBundle(s: Services, entry: BundleEntry, baseUrl: string): Promise<TypedBundle> {
  const response = await s.fetch(`${baseUrl}${entry.path}`);
  if (!response.ok) throw new Error(`bundle ${response.status}`);
  const bundle = (await response.json()) as TypedBundle;
  await s.storage.bundles.put({ bundle_id: entry.id, hash: entry.hash, path: entry.path, bytes: entry.size_bytes, pinned: false, last_opened_at: new Date().toISOString(), source: "cache", kind: bundle.mode, locale: bundle.locale }).catch(() => undefined);
  return bundle;
}

/** Load every needed practice bundle; an unavailable bundle must not silently shorten a redo. */
export async function prepareCheck(s: Services, manifest: Manifest, baseUrl: string, subject: CatalogSubject, kind: CheckKind, scopeId: string, topicId?: string): Promise<PreparedCheck | null> {
  const selected = kind === "placement" ? subject.chapters : subject.chapters.filter((c) => c.id === scopeId);
  const bundles: TypedBundle[] = [];
  const limit = Math.min(100, s.flags.get("learn.find_level_questions"));
  for (const chapter of selected) {
    const entries = chapter.topics.filter((topic) => !topicId || topic.id === topicId).map((topic) => manifest.topics[topic.id]?.bundles.practice).filter((e): e is BundleEntry => Boolean(e));
    bundles.push(...await Promise.all(entries.map((entry) => loadBundle(s, entry, baseUrl))));
    if (kind === "placement" && selectPlacement(bundles, limit).length >= limit) break;
  }
  const questions = kind === "placement" ? selectPlacement(bundles, limit) : selectTestOut(bundles, s.flags.get("learn.test_out_questions_per_topic") ?? Number.POSITIVE_INFINITY);
  if (!questions.length || !bundles.length) return null;
  const [first, ...rest] = bundles as [TypedBundle, ...TypedBundle[]];
  const bundle: TypedBundle = { ...first, math: { ...first.math }, media: { ...first.media }, questions: { ...first.questions } };
  for (const item of rest) { Object.assign(bundle.math, item.math); Object.assign(bundle.media, item.media); Object.assign(bundle.questions, item.questions); }
  const chapters = selected.filter((chapter) => questions.some((q) => q.chapterId === chapter.id));
  const reviewBundles = kind === "placement" ? (await Promise.all(chapters.map(async (chapter) => {
    const entry = manifest.topics[chapter.topics[0]?.id ?? ""]?.bundles.deep_dive;
    return entry ? loadBundle(s, entry, baseUrl).catch(() => null) : null;
  }))).filter((b): b is TypedBundle => b !== null) : [];
  return { kind, subject, chapters, plan: planCheck(questions, { scopeId: topicId ?? scopeId, bundleVersion: `check:${topicId ?? scopeId}`, locale: manifest.locale }), bundle, baseUrl, manifest, reviewBundles, ...(topicId ? { topicId } : {}) };
}

const checkKey = (kind: CheckKind, scopeId: string | null, topicId: string | undefined, loaded: LoadedManifest | null | undefined) =>
  ["smriti", "check", kind, scopeId, topicId, loaded?.profile, loaded?.manifest.locale] as const;

export function usePreparedCheck(kind: CheckKind, scopeId: string | null, enabled = true, topicId?: string) {
  const s = useServices();
  const catalog = useCatalog();
  const loaded = catalog.data;
  const subject = kind === "placement" ? catalog.subjects.find((s) => s.id === scopeId) : catalog.subjects.find((s) => s.chapters.some((c) => c.id === scopeId));
  return useQuery({
    queryKey: checkKey(kind, scopeId, topicId, loaded),
    enabled: enabled && Boolean(scopeId && loaded && subject), staleTime: 5 * 60_000, retry: 1,
    queryFn: () => prepareCheck(s, loaded!.manifest, loaded!.baseUrl, subject!, kind, scopeId!, topicId),
  });
}

/** Discover other subjects in the background without delaying the current check. */
export function usePlacementSubjects(s: Services, loaded: LoadedManifest | null | undefined, subjects: CatalogSubject[], selectedId: string, enabled: boolean): CatalogSubject[] {
  const others = subjects.filter((subject) => subject.id !== selectedId);
  const checks = useQueries({ queries: others.map((subject) => ({
    queryKey: checkKey("placement", subject.id, undefined, loaded),
    enabled: enabled && Boolean(loaded), staleTime: 5 * 60_000, retry: 1,
    queryFn: () => prepareCheck(s, loaded!.manifest, loaded!.baseUrl, subject, "placement", subject.id),
  })) });
  const available = new Set(others.filter((_, index) => checks[index]?.data).map((subject) => subject.id));
  return subjects.filter((subject) => subject.id === selectedId || available.has(subject.id));
}

export function suggestedChapter(prepared: PreparedCheck, result: PlacementResult): CatalogChapter | null {
  if (result.suggestedChapter) return prepared.subject.chapters.find((c) => c.id === result.suggestedChapter) ?? null;
  const last = prepared.chapters.at(-1);
  const index = prepared.subject.chapters.findIndex((c) => c.id === last?.id);
  return prepared.subject.chapters[index + 1] ?? last ?? null;
}

export interface CheckOutcome {
  result: PlacementResult | TestOutResult;
  correct: number;
  total: number;
  xp: number;
  checkId: string;
  marks: { topicId: string; previous: TopicStatusRow | null }[];
}

/** The outbox event, local marks and review queue commit together. */
export async function saveCheck(s: Services, prepared: PreparedCheck, state: LessonState): Promise<CheckOutcome> {
  const result = prepared.kind === "placement"
    ? evaluatePlacement(state, (id) => prepared.subject.chapters.find((chapter) => chapter.id === id)?.topics[0]?.id ?? null)
    : evaluateTestOut(state);
  const checkId = s.newId();
  const marks: CheckOutcome["marks"] = [];
  const outcome = { result, correct: prepared.plan.cards.filter((c) => state.outcomes[c.key]?.correct).length, total: prepared.plan.cards.length, xp: state.xp, checkId, marks };
  if (result.unfinished) return outcome;
  const now = Date.now();
  const timestamp = new Date(now).toISOString();
  if (result.kind === "test_out") {
    const current = s.store.getState();
    const optimistic = result.passed.length ? optimisticTestOutDay(current.streak, current.plant) : null;
    if (result.passed.length) await s.record("topic_tested_out", topicTestedOutPayload(checkId, prepared.chapters[0]!.id, result.passed), async (tx) => {
      for (const topicId of result.passed) {
        const previous = (await tx.topic_status.get(topicId)) ?? null;
        if (previous?.status === "learned") continue;
        await tx.topic_status.put({ topic_id: topicId, status: "learned", learned_via: "test_out", percent: 100, updated_at: timestamp });
        marks.push({ topicId, previous });
      }
      if (optimistic) {
        await tx.profile_snapshot.put({ key: "streak", data: optimistic.streak as unknown as Json, updated_at: timestamp });
        if (optimistic.plant) await tx.profile_snapshot.put({ key: "plant", data: optimistic.plant as unknown as Json, updated_at: timestamp });
      }
    });
    if (optimistic) s.store.setState({ streak: optimistic.streak, ...(optimistic.plant ? { plant: optimistic.plant } : {}) });
  } else {
    const keep = new Set(result.premarkTopics);
    const config = memoryConfigFromFlags(s.flags);
    await s.record("placement_checked", placementCheckedPayload(checkId, prepared.subject.id, result.premarkTopics), async (tx) => {
      const concepts = new Set<string>();
      const index: CardsIndexRow[] = [];
      for (const topic of prepared.subject.chapters.flatMap((chapter) => chapter.topics)) {
        const previous = await tx.topic_status.get(topic.id);
        if (previous?.status === "learned" && previous.learned_via === "placement" && !keep.has(topic.id)) {
          await tx.topic_status.put({ topic_id: topic.id, status: "not_started", learned_via: null, percent: 0, updated_at: timestamp });
        } else if (keep.has(topic.id) && (!previous || previous.status === "not_started" || (previous.status === "learned" && previous.learned_via === "placement"))) {
          if (!previous || previous.status === "not_started") await tx.topic_status.put({ topic_id: topic.id, status: "learned", learned_via: "placement", percent: 100, updated_at: timestamp });
          for (const id of Object.keys(prepared.manifest.topics[topic.id]?.depth ?? {})) concepts.add(id);
          const lesson = prepared.reviewBundles.find((b) => b.topic.id === topic.id);
          for (const card of lesson?.cards ?? []) {
            if (!["formula", "memory_hook", "question", "summary", "worked_example", "derivation", "common_traps"].includes(card.type) || !card.concepts.length) continue;
            index.push({ card_id: card.id, bundle_id: lesson!.id, topic_id: topic.id, concept_ids: card.concepts, kind: card.type });
          }
        }
      }
      await tx.cards_index.putMany(index);
      const ids = [...concepts];
      for (let i = 0; i < ids.length; i += 200) {
        const cards = await tx.srs_cards.all();
        const queued = queueCardsForConcepts({ conceptIds: ids.slice(i, i + 200), source: "lesson", cards, index, now, timeZone: timeZone(), scheduler: s.srs, targetRetention: 0.9, maxNew: config.queueFromPracticeMax, todayQueued: cards.filter((c) => !c.suspended && Date.parse(c.due_at) < endOfLocalDay(localDate(now, timeZone()), timeZone())).length, dailyReviewCap: config.queue.dailyReviewCap });
        await tx.srs_cards.putMany([...queued.started, ...queued.pulledForward]);
        await s.outbox.record(tx, "cards_queued", queued.event);
      }
      await tx.session_state.put({ key: placementResultKey(prepared.subject.id), data: { suggestedChapter: suggestedChapter(prepared, result)?.id ?? null }, updated_at: timestamp });
    });
  }
  try { s.analytics.track("check_completed", { kind: result.kind, subject_id: prepared.subject.id, correct: outcome.correct, total: outcome.total, topics_passed: String(result.kind === "placement" ? result.premarkTopics.length : result.passed.length) }); } catch { /* Progress is already saved. */ }
  return outcome;
}

export async function undoCheck(s: Services, outcome: CheckOutcome): Promise<void> {
  if (!outcome.marks.length) return;
  await s.record("topic_test_out_undone", topicTestOutUndonePayload(outcome.checkId, outcome.marks), async (tx) => {
    for (const mark of outcome.marks) {
      const current = await tx.topic_status.get(mark.topicId);
      if (current?.status !== "learned" || current.learned_via !== "test_out") continue;
      if (mark.previous) await tx.topic_status.put(mark.previous);
      else await tx.topic_status.delete(mark.topicId);
    }
  });
}

/** Reset the chapter's path and resume points; review cards, XP and streak remain. */
export async function resetChapter(s: Services, chapter: CatalogChapter): Promise<void> {
  const ids = new Set(chapter.topics.map((topic) => topic.id));
  await s.record("chapter_reset", chapterResetPayload(chapter.id), async (tx) => {
    await tx.topic_status.deleteMany([...ids]);
    const progress = await tx.lesson_progress.all();
    await tx.lesson_progress.deleteMany(progress.filter((row) => ids.has(row.topic_id)).map((row) => lessonProgressKey(row.topic_id, row.mode)));
  });
  try { s.analytics.track("chapter_progress_reset", { chapter_id: chapter.id }); } catch { /* Progress is already reset. */ }
}
