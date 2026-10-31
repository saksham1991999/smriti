import { createAppStore, InMemoryStorage, Outbox, SrsScheduler, type StorageTables, type SyncEventPayloads, type SyncEventType } from "@smriti/app-core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { createFlags } from "@smriti/config";
import type { Manifest } from "@smriti/content-schema";
import type { LessonState } from "@smriti/lesson-core";
import { describe, expect, it, vi } from "vitest";
import type { Services } from "../src/boot/services";
import { prepareCheck, resetChapter, saveCheck, undoCheck, usePlacementSubjects, type PreparedCheck } from "../src/lib/checks";
import { catalogFrom } from "../src/lib/content";

async function rig() {
  const ids = ["s.c.a", "s.c.b"];
  const entry = (id: string, mode: string) => ({ id: `${id}:${mode}`, path: `${id}.${mode}.json`, hash: `${id}-${mode}`, size_bytes: 1, card_count: 1, is_free: true });
  const manifest = {
    locale: "en", free: { deep_dive_chapters: [] }, subjects: [{ id: "s", name: "Subject", sort: 0, color_family: "physics", chapters: [{ id: "s.c", name: "Chapter", sort: 0, unit: "u", free_deep_dive: true, topics: ids }] }],
    topics: Object.fromEntries(ids.map((id, sort) => [id, { name: id, sort, chapter: "s.c", depth: { [`${id}.concept`]: 2 }, bundles: { practice: entry(id, "practice"), deep_dive: entry(id, "deep_dive") } }])),
  } as unknown as Manifest;
  const files: Record<string, unknown> = {};
  for (const id of ids) {
    const concept = `${id}.concept`;
    files[`${id}.practice.json`] = { id: `${id}:practice`, locale: "en", mode: "practice", topic: { id, chapter: "s.c", subject: "s", name: id }, cards: [], math: {}, media: {}, questions: { [`q.${id}`]: { id: `q.${id}`, type: "mcq_single", depth: 2, concepts: [{ id: concept, weight: 1 }], use: ["practice", "placement"] } } };
    files[`${id}.deep_dive.json`] = { id: `${id}:deep_dive`, locale: "en", mode: "deep_dive", topic: { id, chapter: "s.c", subject: "s", name: id }, cards: [{ id: `${id}:dd:01`, type: "summary", concepts: [concept] }], math: {}, media: {}, questions: {} };
  }
  const subject = catalogFrom(manifest)[0]!;
  const storage = new InMemoryStorage();
  const store = createAppStore();
  store.setState({ streak: { current: 0, longest: 0, today_qualified: false, freezes_equipped: 0, freezes_available: 0, rest_day: null, at_risk: false }, plant: { stage: "seed", health: "thriving", study_days: 0, next_stage_at: 1 } });
  const outbox = new Outbox({ crypto, clock: Date.now, timeZone: () => "Asia/Kolkata" });
  const fetch = vi.fn(async (url: string) => ({ ok: true, json: async () => files[new URL(url).pathname.replace(/^\/c\//, "")] }));
  const services = {
    storage, store, outbox, fetch, flags: createFlags(), srs: new SrsScheduler({ enableFuzz: false }),
    newId: () => crypto.randomUUID(), analytics: { track: vi.fn() },
    async record<T extends SyncEventType>(type: T, payload: SyncEventPayloads[T], local?: (tx: StorageTables) => Promise<void>) {
      await storage.transaction(async (tx) => { await local?.(tx); await outbox.record(tx, type, payload); });
    },
  } as unknown as Services;
  return { services, storage, fetch, manifest, subject };
}

function completed(prepared: PreparedCheck, correct: boolean): LessonState {
  return { phase: "complete", plan: prepared.plan, outcomes: Object.fromEntries(prepared.plan.cards.map((card) => [card.key, { correct, firstTry: true, confidence: "sure" }])), xp: 5 } as unknown as LessonState;
}

describe("web checks", () => {
  it("saves placement and review cards, then replaces only placement marks on a redo", async () => {
    const { services, storage, manifest, subject } = await rig();
    const check = await prepareCheck(services, manifest, "http://fixture/c/", subject, "placement", subject.id);
    expect(check).not.toBeNull();
    const topic = subject.chapters[0]!.topics[0]!.id;
    await saveCheck(services, check!, completed(check!, true));
    expect(await storage.topic_status.get(topic)).toMatchObject({ status: "learned", learned_via: "placement" });
    expect((await storage.srs_cards.all()).some((card) => card.topic_id === topic)).toBe(true);
    expect((await storage.outbox.all()).map((event) => event.type)).toEqual(["cards_queued", "placement_checked"]);
    await saveCheck(services, check!, completed(check!, false));
    expect(await storage.topic_status.get(topic)).toMatchObject({ status: "not_started", learned_via: null });
  });

  it("undoes only the topics changed by the test and keeps a later lesson", async () => {
    const { services, storage, manifest, subject } = await rig();
    const chapter = subject.chapters[0]!;
    const check = (await prepareCheck(services, manifest, "http://fixture/c/", subject, "test-out", chapter.id))!;
    const outcome = await saveCheck(services, check, completed(check, true));
    expect(outcome.marks.length).toBeGreaterThan(1);
    expect(services.store.getState().streak).toMatchObject({ current: 1, today_qualified: true });
    const keep = outcome.marks[0]!.topicId;
    await storage.topic_status.put({ topic_id: keep, status: "learned", learned_via: "lesson", percent: 100, updated_at: new Date().toISOString() });
    await undoCheck(services, outcome);
    expect((await storage.topic_status.get(keep))?.learned_via).toBe("lesson");
    expect(await storage.topic_status.get(outcome.marks[1]!.topicId)).toBeUndefined();
    expect((await storage.outbox.all()).at(-1)?.type).toBe("topic_test_out_undone");
    expect(services.store.getState().streak?.current).toBe(1);
  });

  it("does not produce a partial check when a practice bundle cannot load", async () => {
    const { services, fetch, manifest, subject } = await rig();
    fetch.mockRejectedValueOnce(new Error("offline"));
    await expect(prepareCheck(services, manifest, "http://fixture/c/", subject, "placement", subject.id)).rejects.toThrow("offline");
  });

  it("offers only other subjects with available placement questions", async () => {
    const { services, fetch, manifest, subject } = await rig();
    const second = { ...subject, id: "s2", name: "Second subject" };
    const empty = { ...subject, id: "s3", name: "No questions", chapters: [] };
    const chapter = subject.chapters[0]!;
    const topic = chapter.topics[0]!;
    const entry = manifest.topics[topic.id]!;
    manifest.topics.unavailable = { ...entry, bundles: { ...entry.bundles, practice: { ...entry.bundles.practice!, path: "unavailable.json" } } };
    const unavailable = { ...subject, id: "s4", name: "Unavailable", chapters: [{ ...chapter, topics: [{ ...topic, id: "unavailable" }] }] };
    const originalFetch = fetch.getMockImplementation()!;
    fetch.mockImplementation(async (url) => url.endsWith("unavailable.json") ? { ok: false, json: async () => null } : originalFetch(url));
    const subjects = [subject, second, empty, unavailable];
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client: queryClient }, children);
    const loaded = { profile: "fixture", manifest, baseUrl: "http://fixture/c/" };
    const { result, rerender, unmount } = renderHook(({ selected }) => usePlacementSubjects(services, loaded, subjects, selected, true), { wrapper, initialProps: { selected: subject.id } });
    await waitFor(() => expect(result.current.map((s) => s.id)).toEqual(["s", "s2"]));
    expect(fetch).toHaveBeenCalledWith("http://fixture/c/unavailable.json");
    rerender({ selected: "s2" });
    await waitFor(() => expect(result.current.map((s) => s.id)).toEqual(["s", "s2"]));
    unmount();
    queryClient.clear();
  });

  it("keeps a successful check and reset when analytics fails", async () => {
    const { services, storage, manifest, subject } = await rig();
    vi.mocked(services.analytics.track).mockImplementation(() => { throw new Error("analytics unavailable"); });
    const chapter = subject.chapters[0]!;
    const check = (await prepareCheck(services, manifest, "http://fixture/c/", subject, "test-out", chapter.id))!;
    const outcome = await saveCheck(services, check, completed(check, true));
    expect(outcome.marks.length).toBeGreaterThan(0);
    await resetChapter(services, chapter);
    expect(await storage.topic_status.get(chapter.topics[0]!.id)).toBeUndefined();
    expect((await storage.outbox.all()).map((event) => event.type)).toEqual(["topic_tested_out", "chapter_reset"]);
  });

  it("checks one topic and resets a chapter without clearing reviews or the streak", async () => {
    const { services, storage, manifest, subject } = await rig();
    const chapter = subject.chapters[0]!;
    const first = chapter.topics[0]!.id;
    const check = (await prepareCheck(services, manifest, "http://fixture/c/", subject, "test-out", chapter.id, first))!;
    expect(new Set(check.plan.cards.map((card) => card.topicId))).toEqual(new Set([first]));
    await saveCheck(services, check, completed(check, true));
    await storage.srs_cards.put(services.srs.newCard(`c:${first}:dd:01`, Date.now()));
    await storage.lesson_progress.put({ topic_id: first, mode: "deep_dive", bundle_hash: "hash", last_card_index: 1, cards_seen: 1, bites_completed: [], best_score: null, completed_at: null, updated_at: new Date().toISOString() });
    await resetChapter(services, chapter);
    expect(await storage.topic_status.get(first)).toBeUndefined();
    expect(await storage.lesson_progress.get(`${first}|deep_dive`)).toBeUndefined();
    expect(await storage.srs_cards.count()).toBe(1);
    expect(services.store.getState().streak?.today_qualified).toBe(true);
    expect((await storage.outbox.all()).at(-1)?.type).toBe("chapter_reset");
  });
});
