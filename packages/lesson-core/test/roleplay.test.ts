import type { components } from "@smriti/api-client";
import { describe, expect, it } from "vitest";

import {
  initialRolePlay,
  reduceRolePlay,
  rolePlayControls,
  RolePlaySession,
  type RolePlayCardData,
  type RolePlayChatWire,
  type RolePlayEvent,
  type RolePlayLocale,
  type RolePlayPort,
  type RolePlayTurnInput,
  type RolePlayTurnWire,
} from "../src/index.js";

// Compile-time checks against the generated client: its answers fit the wire types, and our turn
// body is a valid `RoleplayTurnIn`.
type S = components["schemas"];
export const chatFits = (c: S["RoleplayChat"]): RolePlayChatWire => c;
export const turnFits = (t: S["RoleplayTurnOut"]): RolePlayTurnWire => t;
export const inputFits = (i: RolePlayTurnInput): S["RoleplayTurnIn"] => i;
export const startBodyFits = (cardId: string, locale: RolePlayLocale): S["RoleplayStart"] => ({ card_id: cardId, locale });

/** Placeholder test data, not lesson content. */
const CARD = {
  id: "fx.card:dd:10",
  type: "roleplay",
  character: { name: "C", era: "E", portrait: "img.c" },
  persona_prompt: "p",
  goals: ["g0", "g1"],
  guardrails: ["x"],
  opening_line: "opening",
  suggested_replies: ["r0", "r1", "r2"],
} as unknown as RolePlayCardData;

const msgs = (...texts: [string, "student" | "character"][]) => texts.map(([text, role], i) => ({ id: `m${i}`, role, text, created_at: "t" }));
const chat = (o: Partial<RolePlayTurnWire> = {}): RolePlayTurnWire => ({
  session_id: "s1",
  card_id: CARD.id,
  status: "open",
  end_reason: null,
  turns: 0,
  max_turns: 6,
  goals_total: 2,
  goals_met: [],
  messages: msgs(["opening", "character"]),
  summary: null,
  ...o,
});
const apiErr = (status: number, code: string, extra: Record<string, unknown> = {}) =>
  Object.assign(new Error(code), { status, code, problem: { status, code, ...extra } });

type Answer<T> = T | Error;
function fakePort(a: { start?: Answer<RolePlayChatWire>[]; turn?: Answer<RolePlayTurnWire>[]; wrapUp?: Answer<RolePlayChatWire>[] }) {
  const calls: string[] = [];
  const inputs: RolePlayTurnInput[] = [];
  const next = async <T>(list: Answer<T>[] | undefined, name: string): Promise<T> => {
    const v = list?.shift();
    if (v === undefined) throw new Error(`no answer for ${name}`);
    if (v instanceof Error) throw v;
    return v;
  };
  const port: RolePlayPort = {
    start: (cardId, locale) => (calls.push(`start ${cardId} ${locale}`), next(a.start, "start")),
    turn: (sessionId, input) => (calls.push(`turn ${sessionId}`), inputs.push(input), next(a.turn, "turn")),
    wrapUp: (sessionId) => (calls.push(`wrap ${sessionId}`), next(a.wrapUp, "wrapUp")),
  };
  return { port, calls, inputs };
}

function session(a: Parameters<typeof fakePort>[0], o: { online?: boolean; repliesOnly?: boolean; locale?: "en" | "hi" } = {}) {
  const fake = fakePort(a);
  const events: RolePlayEvent[] = [];
  let n = 0;
  const s = new RolePlaySession({
    card: CARD,
    locale: o.locale ?? "en",
    online: o.online ?? true,
    repliesOnly: o.repliesOnly ?? false,
    port: fake.port,
    newId: () => `cm-${++n}`,
    onEvent: (e) => events.push(e),
  });
  return { s, events, ...fake, names: () => events.map((e) => e.name) };
}

describe("role play: before the chat", () => {
  it("shows the opening line, the reply chips and the goals at once, online or offline", () => {
    for (const online of [true, false]) {
      const st = initialRolePlay({ card: CARD, locale: "en", online, repliesOnly: false });
      expect(st.phase).toBe(online ? "ready" : "offline");
      expect(st.messages).toEqual([{ id: "opening", role: "character", text: "opening" }]);
      expect(st.replies.map((r) => r.text)).toEqual(["r0", "r1", "r2"]);
      expect(st.goals).toEqual([{ text: "g0", met: false }, { text: "g1", met: false }]);
      expect(rolePlayControls(st)).toMatchObject({ replies: online, text: online, continue: false, skip: true, wrapUp: false });
    }
  });

  it("offline: read only; [Skip for now] is a skip (never a miss) and marks the card to revisit", async () => {
    const t = session({}, { online: false });
    await t.s.send({ replyIndex: 0 });
    expect(t.calls).toEqual([]);
    expect(t.s.state.phase).toBe("offline");
    await t.s.dispatch({ type: "skip" });
    expect(t.s.state).toMatchObject({ phase: "done", result: "skipped", revisit: true });
    expect(t.names()).toEqual(["roleplay_skipped"]);
  });

  it("follows the connection until the chat starts", () => {
    let st = initialRolePlay({ card: CARD, locale: "en", online: true, repliesOnly: false });
    st = reduceRolePlay(st, { type: "online", online: false });
    expect(st.phase).toBe("offline");
    st = reduceRolePlay(st, { type: "online", online: true });
    expect(st.phase).toBe("ready");
  });
});

describe("role play: turns", () => {
  it("a chip starts the chat and sends its index; goals, chips and controls follow the server", async () => {
    const t = session({
      start: [chat()],
      turn: [
        chat({ turns: 1, goals_met: [1], messages: msgs(["opening", "character"], ["r1", "student"], ["a1", "character"]) }),
        chat({ turns: 2, goals_met: [1], messages: msgs(["opening", "character"], ["r1", "student"], ["a1", "character"], ["typed", "student"], ["a2", "character"]) }),
      ],
    });
    const sending = t.s.send({ replyIndex: 1 });
    expect(t.s.state).toMatchObject({ phase: "sending", pending: { text: "r1", replyIndex: 1, via: "chip" } });
    await sending;
    expect(t.calls).toEqual(["start fx.card:dd:10 en", "turn s1"]);
    expect(t.inputs[0]).toEqual({ client_message_id: "cm-1", reply_index: 1 });
    const st = t.s.state;
    expect(st.phase).toBe("chatting");
    expect(st.messages.map((m) => m.text)).toEqual(["opening", "r1", "a1"]);
    expect(st.goals.map((g) => g.met)).toEqual([false, true]);
    expect(st.replies.map((r) => r.index)).toEqual([0, 2]);
    expect(rolePlayControls(st)).toMatchObject({ continue: true, wrapUp: false });
    await t.s.send({ text: "  typed  " });
    expect(t.inputs[1]).toEqual({ client_message_id: "cm-2", text: "typed" });
    expect(rolePlayControls(t.s.state).wrapUp).toBe(true);
    expect(t.names()).toEqual(["roleplay_started", "roleplay_turn", "roleplay_turn"]);
    expect(t.events[2]?.props).toEqual({ card_id: CARD.id, input: "typed", goals_met: "1", turns: "2", capped: "false" });
  });

  it("replies only (under 13): typed text never leaves the device; empty text is ignored", async () => {
    const t = session({}, { repliesOnly: true });
    await t.s.send({ text: "hi" });
    expect(t.s.state).toMatchObject({ phase: "ready", inputError: "replies_only" });
    expect(rolePlayControls(t.s.state).text).toBe(false);
    const u = session({});
    await u.s.send({ text: "   " });
    expect(u.s.state.phase).toBe("ready");
    expect(u.calls).toEqual([]);
  });

  it("step out and crisis are not counted; [Back to the story] returns to the chat", async () => {
    const t = session({ start: [chat()], turn: [chat({ step_out: true }), chat({ safety: "crisis", helplines: [{ name: "h", number: "1" }] })] });
    await t.s.send({ replyIndex: 0 });
    expect(t.s.state).toMatchObject({ phase: "step_out", turns: 0, pending: null });
    expect(t.s.state.replies).toHaveLength(3);
    expect(rolePlayControls(t.s.state)).toMatchObject({ backToStory: true, replies: false });
    await t.s.dispatch({ type: "back_to_story" });
    expect(t.s.state.phase).toBe("chatting");
    await t.s.send({ text: "x" });
    expect(t.s.state).toMatchObject({ phase: "crisis", helplines: [{ name: "h", number: "1" }] });
    await t.s.dispatch({ type: "back_to_story" });
    expect(t.s.state).toMatchObject({ phase: "chatting", helplines: [] });
    expect(t.names()).toEqual(["roleplay_started"]);
  });

  it("the turn cap ends the chat with the summary in the learner's language; [Continue lesson] completes", async () => {
    const summary = { found_out: [{ en: "f-en", hi: "f-hi" }], concepts: [{ id: "c1", name: { en: "n-en", hi: "n-hi" } }] };
    const t = session({ start: [chat()], turn: [chat({ turns: 6, status: "ended", end_reason: "turn_cap", goals_met: [0], summary })] }, { locale: "hi" });
    await t.s.send({ replyIndex: 0 });
    expect(t.s.state).toMatchObject({ phase: "ended", endReason: "turn_cap", summary: { foundOut: ["f-hi"], concepts: [{ id: "c1", name: "n-hi" }] } });
    expect(rolePlayControls(t.s.state)).toMatchObject({ continue: true, skip: false, replies: false });
    await t.s.dispatch({ type: "continue" });
    expect(t.s.state).toMatchObject({ phase: "done", result: "completed", revisit: false });
    expect(t.events.at(-1)).toMatchObject({ name: "roleplay_completed", props: { capped: "true", goals_met: "1", turns: "6" } });
  });

  it("[Wrap up] ends the chat now; a failed wrap-up stays in the chat", async () => {
    const t = session({ start: [chat()], turn: [chat({ turns: 1 }), chat({ turns: 2 })], wrapUp: [apiErr(503, "roleplay_unavailable"), chat({ turns: 2, status: "ended", end_reason: "wrap_up" })] });
    await t.s.send({ replyIndex: 0 });
    await t.s.send({ replyIndex: 1 });
    await t.s.dispatch({ type: "wrap_up" });
    expect(t.s.state).toMatchObject({ phase: "chatting", error: "roleplay_unavailable" });
    await t.s.dispatch({ type: "wrap_up" });
    expect(t.s.state).toMatchObject({ phase: "ended", endReason: "wrap_up" });
    expect(t.calls.filter((c) => c.startsWith("wrap"))).toHaveLength(2);
  });

  it("a chat that already ended (409 roleplay_ended, or a resumed chat) shows its summary", async () => {
    const ended = chat({ status: "ended", end_reason: "goals_met", turns: 3 });
    const t = session({ start: [chat()], turn: [apiErr(409, "roleplay_ended")], wrapUp: [ended] });
    await t.s.send({ replyIndex: 0 });
    expect(t.calls).toEqual(["start fx.card:dd:10 en", "turn s1", "wrap s1"]);
    expect(t.s.state).toMatchObject({ phase: "ended", endReason: "goals_met" });
    const r = session({ start: [ended] });
    await r.s.send({ replyIndex: 0 });
    expect(r.calls).toEqual(["start fx.card:dd:10 en"]);
    expect(r.s.state.phase).toBe("ended");
  });
});

describe("role play: errors", () => {
  it("503 and a lost connection: [Try again] resends the same client_message_id", async () => {
    const t = session({ start: [new TypeError("fetch failed"), chat()], turn: [apiErr(503, "roleplay_unavailable"), chat({ turns: 1 })] });
    await t.s.send({ replyIndex: 2 });
    expect(t.s.state).toMatchObject({ phase: "error", error: "network_error", pending: { clientMessageId: "cm-1" } });
    expect(rolePlayControls(t.s.state).retry).toBe(true);
    await t.s.dispatch({ type: "retry" });
    expect(t.s.state).toMatchObject({ phase: "error", error: "roleplay_unavailable" });
    await t.s.dispatch({ type: "retry" });
    expect(t.s.state).toMatchObject({ phase: "chatting", turns: 1, error: null });
    expect(t.inputs.map((i) => i.client_message_id)).toEqual(["cm-1", "cm-1"]);
  });

  it("a refused input goes back to the chat with the code; nothing is pending", async () => {
    const t = session({ start: [chat()], turn: [apiErr(422, "too_long")] });
    await t.s.send({ text: "long" });
    expect(t.s.state).toMatchObject({ phase: "chatting", inputError: "too_long", pending: null });
    await t.s.send({ replyIndex: 7 });
    expect(t.s.state.inputError).toBe("unknown_reply");
  });

  it("the free daily cap blocks the start: read only, [Continue lesson] skips and revisits", async () => {
    const t = session({ start: [apiErr(429, "roleplay_daily_cap", { limit: 2, under_13: true, resets_at: "2026-11-02T00:00:00+05:30" })] });
    await t.s.send({ replyIndex: 0 });
    expect(t.s.state).toMatchObject({ phase: "blocked", block: { code: "roleplay_daily_cap", limit: 2, under13: true, resetsAt: "2026-11-02T00:00:00+05:30" } });
    expect(rolePlayControls(t.s.state)).toMatchObject({ replies: false, continue: true });
    await t.s.dispatch({ type: "continue" });
    expect(t.s.state).toMatchObject({ result: "skipped", revisit: true });
    expect(t.names()).toEqual(["roleplay_started", "roleplay_skipped"]);
  });

  it("age, a running mock, an unknown card and the tutor switch block without a revisit", async () => {
    for (const [status, code] of [[403, "roleplay_not_for_age"], [409, "exam_in_progress"], [404, "unknown_card"], [403, "tutor_disabled"]] as const) {
      const t = session({ start: [apiErr(status, code)] });
      await t.s.send({ replyIndex: 0 });
      expect(t.s.state).toMatchObject({ phase: "blocked", block: { code } });
      await t.s.dispatch({ type: "skip" });
      expect(t.s.state).toMatchObject({ result: "skipped", revisit: false });
    }
  });

  it("[Skip] during a turn: the late answer is ignored", async () => {
    let release: (c: RolePlayTurnWire) => void = () => {};
    const gate = new Promise<RolePlayTurnWire>((r) => (release = r));
    const port: RolePlayPort = { start: async () => chat(), turn: () => gate, wrapUp: async () => chat() };
    const s = new RolePlaySession({ card: CARD, locale: "en", online: true, repliesOnly: false, port, newId: () => "id" });
    const sending = s.send({ replyIndex: 0 });
    await new Promise((r) => setTimeout(r, 0));
    // The state changes at once; the call waits for the turn in flight.
    const skipping = s.dispatch({ type: "skip" });
    expect(s.state).toMatchObject({ phase: "done", result: "skipped" });
    release(chat({ turns: 1 }));
    await Promise.all([sending, skipping]);
    expect(s.state).toMatchObject({ phase: "done", result: "skipped", turns: 0 });
  });
});

describe("role play: fix round 1", () => {
  it("one server call at a time: connection changes during a turn never send it twice", async () => {
    let release: (c: RolePlayTurnWire) => void = () => {};
    const turns: string[] = [];
    const port: RolePlayPort = {
      start: async () => chat(),
      turn: (_id, input) => {
        turns.push(input.client_message_id);
        return new Promise<RolePlayTurnWire>((r) => (release = r));
      },
      wrapUp: async () => chat(),
    };
    const s = new RolePlaySession({ card: CARD, locale: "en", online: true, repliesOnly: false, port, newId: () => "cm" });
    const sending = s.send({ replyIndex: 0 });
    await new Promise((r) => setTimeout(r, 0));
    const off = s.dispatch({ type: "online", online: false });
    const on = s.dispatch({ type: "online", online: true });
    await new Promise((r) => setTimeout(r, 0));
    expect(turns).toEqual(["cm"]);
    release(chat({ turns: 1, messages: msgs(["opening", "character"], ["r0", "student"], ["a", "character"]) }));
    await Promise.all([sending, off, on]);
    expect(turns).toEqual(["cm"]);
    expect(s.state).toMatchObject({ phase: "chatting", turns: 1 });
  });

  it("the chat starts in the lesson's language", async () => {
    const t = session({ start: [chat()], turn: [chat({ turns: 1 })] }, { locale: "hi" });
    await t.s.send({ replyIndex: 0 });
    expect(t.calls[0]).toBe("start fx.card:dd:10 hi");
  });

  it("a retried turn whose first answer was lost (a step-out the first time) counts nothing", async () => {
    const t = session({ start: [chat()], turn: [new TypeError("lost"), chat({ turns: 0 })] });
    await t.s.send({ replyIndex: 0 });
    expect(t.s.state.phase).toBe("error");
    await t.s.dispatch({ type: "retry" });
    expect(t.inputs.map((i) => i.client_message_id)).toEqual(["cm-1", "cm-1"]);
    expect(t.s.state).toMatchObject({ phase: "chatting", turns: 0 });
    expect(t.s.state.replies.map((r) => r.index)).toEqual([0, 1, 2]);
    expect(t.names()).toEqual(["roleplay_started"]);
  });
});
