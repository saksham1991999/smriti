/**
 * The web adapters for role play (AI-21), photo doubts (AI-16 to AI-19) and narration, driven
 * through the shared sessions against the fake API (the same handlers the e2e build runs).
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createApiClient, newIdempotencyKey } from "@smriti/api-client";
import { PhotoDoubtSession, type LessonProgressRow } from "@smriti/app-core";
import { RolePlaySession, type AudioEvent, type RolePlayCardData } from "@smriti/lesson-core";
import { createFakeApi } from "../src/dev/fake-api";
import { sniffImage } from "../src/dev/fake-api/photodoubt";
import { createAudioPort } from "../src/lib/narration";
import { fitLongEdge, photoDoubtPort } from "../src/lib/photoDoubt";
import { markRevisit, offersRolePlay, rolePlayPort, type ProgressWithRevisit } from "../src/lib/rolePlay";
import { sessionScope } from "../src/lib/practice";
import { gateBand } from "../src/screens/ai/PhotoDoubt";

const OUT = join(__dirname, "..", "..", "..", "tools", "content-publish", "out");
const BASE = "http://fake.test";

async function setup() {
  const fake = createFakeApi({ baseUrl: BASE, contentBaseUrl: "/c", loadContent: async (p) => JSON.parse(await readFile(join(OUT, p), "utf8")) });
  let token = "";
  const requests: Request[] = [];
  const client = createApiClient({
    baseUrl: BASE,
    getAccessToken: () => token,
    fetch: (async (input: Request) => {
      requests.push(input.clone());
      return (await fake.intercept(input)) ?? new Response(null, { status: 404 });
    }) as typeof fetch,
  });
  const res = await fake.intercept(new Request(`${BASE}/v1/dev/auth/anonymous`, { method: "POST" }));
  token = ((await res!.json()) as { access_token: string }).access_token;
  const user = Object.values(fake.db().users)[0]!;
  return { fake, client, user, requests };
}

async function roleplayCard(): Promise<RolePlayCardData> {
  const m = JSON.parse(await readFile(join(OUT, "manifests/fx-exam-2027.en.json"), "utf8")) as { topics: Record<string, { bundles: { deep_dive: { path: string } } }> };
  const b = JSON.parse(await readFile(join(OUT, m.topics["fx.chapter-a.topic-c"]!.bundles.deep_dive.path), "utf8")) as { cards: RolePlayCardData[] };
  return b.cards.find((c) => c.type === "roleplay")!;
}

afterEach(() => localStorage.clear());

describe("role play port", () => {
  it("starts on the first reply, counts turns, wraps up with the summary", async () => {
    const { client } = await setup();
    const card = await roleplayCard();
    const events: string[] = [];
    const rp = new RolePlaySession({ card, locale: "en", online: true, repliesOnly: false, port: rolePlayPort(client), newId: newIdempotencyKey, onEvent: (e) => events.push(e.name) });
    let s = await rp.send({ replyIndex: 0 });
    expect(s.phase).toBe("chatting");
    expect(s.sessionId).toBeTruthy();
    expect(s.messages.map((m) => m.role)).toEqual(["character", "student", "character"]);
    expect(s.replies.map((r) => r.index)).toEqual([1]);
    s = await rp.send({ text: "Why?" });
    expect(s.turns).toBe(2);
    expect(s.goals.filter((g) => g.met)).toHaveLength(1);
    s = await rp.dispatch({ type: "wrap_up" });
    expect(s.phase).toBe("ended");
    expect(s.summary?.foundOut).toEqual(["Fixture goal 1"]);
    s = await rp.dispatch({ type: "continue" });
    expect(s.result).toBe("completed");
    expect(events).toEqual(["roleplay_started", "roleplay_turn", "roleplay_turn", "roleplay_completed"]);
  });

  it("blocks at the daily cap with the under-13 copy flag, and marks the card to revisit", async () => {
    localStorage.setItem("smriti.fake-api.roleplay", "cap_u13");
    const { client } = await setup();
    const rp = new RolePlaySession({ card: await roleplayCard(), locale: "en", online: true, repliesOnly: true, port: rolePlayPort(client), newId: newIdempotencyKey });
    let s = await rp.send({ replyIndex: 0 });
    expect(s.phase).toBe("blocked");
    expect(s.block).toMatchObject({ code: "roleplay_daily_cap", limit: 2, under13: true });
    s = await rp.dispatch({ type: "continue" });
    expect(s).toMatchObject({ result: "skipped", revisit: true });
  });

  it("keeps the revisit list when the progress row already exists", async () => {
    const rows = new Map<string, ProgressWithRevisit>();
    const storage = { lesson_progress: { get: async (k: string) => rows.get(k), put: async (r: LessonProgressRow) => void rows.set(`${r.topic_id}|${r.mode}`, r) } };
    rows.set("t|deep_dive", { topic_id: "t", mode: "deep_dive", bundle_hash: "h", last_card_index: 3, cards_seen: 4, bites_completed: ["b1"], best_score: null, completed_at: null, updated_at: "" });
    await markRevisit(storage as never, { topicId: "t", mode: "deep_dive", bundleHash: "h2", cardId: "c1" });
    await markRevisit(storage as never, { topicId: "t", mode: "deep_dive", bundleHash: "h2", cardId: "c1" });
    expect(rows.get("t|deep_dive")).toMatchObject({ last_card_index: 3, bites_completed: ["b1"], bundle_hash: "h", revisit_card_ids: ["c1"] });
  });
});

describe("role play: language and age", () => {
  it("starts the chat in the lesson's language and keeps it for every turn", async () => {
    const { client, requests } = await setup();
    const rp = new RolePlaySession({ card: await roleplayCard(), locale: "hi", online: true, repliesOnly: false, port: rolePlayPort(client), newId: newIdempotencyKey });
    const s = await rp.send({ replyIndex: 0 });
    expect(s.messages[0]?.text).toBe("फ़िक्स्चर पंक्ति C10");
    const start = requests.find((r) => r.url.endsWith("/v1/roleplay/chats"))!;
    expect(await start.json()).toMatchObject({ locale: "hi" });
    const turn = await requests.filter((r) => r.url.endsWith("/turns")).at(-1)!.json();
    expect(turn).toMatchObject({ reply_index: 0 });
  });

  it("refuses an under-10 learner with 403 roleplay_not_for_age, and the host offers no chat", async () => {
    const { client, user } = await setup();
    user.events.push({ event_id: crypto.randomUUID(), type: "settings_changed", payload: { key: "age_band", value: "u10" }, occurred_at: new Date().toISOString(), tz: "UTC" } as never);
    const rp = new RolePlaySession({ card: await roleplayCard(), locale: "en", online: true, repliesOnly: true, port: rolePlayPort(client), newId: newIdempotencyKey });
    const s = await rp.send({ replyIndex: 0 });
    expect(s).toMatchObject({ phase: "blocked", block: { code: "roleplay_not_for_age" } });
    expect(offersRolePlay("u10")).toBe(false);
    expect(offersRolePlay("10_12")).toBe(true);
  });
});

describe("photo doubt port", () => {
  it("aborts the solve stream when the session is disposed", async () => {
    const { client, user, requests } = await setup();
    user.entitlement = { plan: "pro", pro_until: null };
    const pd = new PhotoDoubtSession<Blob, AbortSignal>({ port: photoDoubtPort(client, null), newId: newIdempotencyKey, online: true, queueable: false, revealText: "x", abortController: () => new AbortController() });
    pd.pick();
    pd.picked(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], { type: "image/jpeg" }));
    await pd.use();
    void pd.solve();
    await expect.poll(() => requests.some((r) => r.url.endsWith("/solve"))).toBe(true);
    const solve = requests.find((r) => r.url.endsWith("/solve"))!;
    expect(solve.signal.aborted).toBe(false);
    pd.dispose();
    expect(solve.signal.aborted).toBe(true);
  });

  it("treats an unknown age band as a teen's, and a fixed question set as the drill scope", () => {
    expect(gateBand(null)).toBe("13_17");
    expect(gateBand("18p")).toBe("18p");
    expect(sessionScope({ topicId: "t", questionIds: ["q1", "q2"] })).toEqual({ question_ids: ["q1", "q2"], source: "photo_doubt" });
    expect(sessionScope({ topicId: "t" })).toEqual({ topic_id: "t", source: "topic" });
  });

  const jpeg = () => new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])], { type: "image/jpeg" });

  it("uploads, confirms, streams a hint, then the full solution and the similar questions", async () => {
    const { client, user } = await setup();
    user.entitlement = { plan: "pro", pro_until: new Date(Date.now() + 864e5).toISOString() };
    const steps: string[] = [];
    const pd = new PhotoDoubtSession<Blob>({ port: photoDoubtPort(client, "fx-exam-2027"), newId: newIdempotencyKey, online: true, queueable: false, revealText: "Show full solution", onEvent: (e) => steps.push(e.props.step) });
    pd.pick();
    pd.picked(jpeg());
    let s = await pd.use();
    expect(s.phase).toBe("confirm");
    expect(s.questionText).toContain("Fixture question");
    pd.edit("Fixture question, edited");
    s = await pd.solve();
    expect(s.phase).toBe("done");
    expect(s.answer).toMatch(/^Fixture hint/);
    expect(s.revealed).toBe(false);
    expect(s.similar.status).toBe("ready");
    expect(s.similar.questionIds.length).toBeGreaterThan(0);
    s = await pd.solve(true);
    expect(s).toMatchObject({ phase: "done", revealed: true });
    expect(s.answer).toMatch(/^Fixture full solution/);
    expect(steps).toEqual(["upload", "read_ok", "edited", "solved", "solved"]);
  });

  it("refuses a free student, reads a blurry photo as unreadable, and rejects a non-image", async () => {
    const { client, user } = await setup();
    const pd = () => new PhotoDoubtSession<Blob>({ port: photoDoubtPort(client, null), newId: newIdempotencyKey, online: true, queueable: false, revealText: "x" });
    const free = pd();
    free.pick();
    free.picked(jpeg());
    expect((await free.use()).block).toEqual({ code: "pro_required" });
    user.entitlement = { plan: "pro", pro_until: null };
    localStorage.setItem("smriti.fake-api.photo_doubt", "unreadable");
    const blurry = pd();
    blurry.pick();
    blurry.picked(jpeg());
    expect((await blurry.use()).unreadable).toEqual({ status: "unreadable", reason: "blurry" });
    localStorage.removeItem("smriti.fake-api.photo_doubt");
    const text = pd();
    text.pick();
    text.picked(new Blob(["not a photo"], { type: "image/jpeg" }));
    expect((await text.use()).unreadable).toEqual({ status: "unreadable", reason: "unsupported_photo" });
  });

  it("merges dev flags into /v1/config only when they are set", async () => {
    const { fake } = await setup();
    const flags = async () => ((await (await fake.intercept(new Request(`${BASE}/v1/config`)))!.json()) as { flags: Record<string, unknown> }).flags;
    expect(await flags()).toEqual({});
    localStorage.setItem("smriti.fake-api.flags", JSON.stringify({ "feature.photo_doubt": true }));
    expect(await flags()).toEqual({ "feature.photo_doubt": true });
  });

  it("fits the long edge to 2048 px and sniffs the file type from its bytes", () => {
    expect(fitLongEdge(4000, 3000)).toEqual({ width: 2048, height: 1536 });
    expect(fitLongEdge(1000, 3000)).toEqual({ width: 683, height: 2048 });
    expect(fitLongEdge(800, 600)).toEqual({ width: 800, height: 600 });
    expect(sniffImage(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe("image/png");
    expect(sniffImage(new TextEncoder().encode("hello"))).toBeNull();
  });
});

describe("audio port", () => {
  it("plays, pauses, resumes and stops one track, and reports the end", async () => {
    const calls: string[] = [];
    const el = Object.assign(new EventTarget(), {
      src: "",
      currentTime: 5,
      preload: "",
      attrs: {} as Record<string, string>,
      play: () => (calls.push("play"), Promise.resolve()),
      pause: () => void calls.push("pause"),
      load: () => void calls.push("load"),
      getAttribute(this: { src: string }) {
        return this.src || null;
      },
      removeAttribute(this: { src: string }) {
        this.src = "";
      },
    });
    const port = createAudioPort(el as unknown as HTMLAudioElement);
    const seen: AudioEvent[] = [];
    const off = port.subscribe((e) => seen.push(e));
    port.play("/c/assets/a.mp3");
    expect(el.src).toBe("/c/assets/a.mp3");
    expect(el.currentTime).toBe(0);
    port.pause();
    port.resume();
    el.dispatchEvent(new Event("ended"));
    port.stop();
    expect(el.src).toBe("");
    off();
    el.dispatchEvent(new Event("ended"));
    expect(calls).toEqual(["pause", "play", "pause", "play", "pause", "load"]);
    expect(seen).toEqual([{ type: "ended" }]);
  });
});
