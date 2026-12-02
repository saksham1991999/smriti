import { describe, expect, it, vi } from "vitest";
import { toWireResponse, type EventEnvelope, type LessonPlan } from "@smriti/lesson-core";
import type { Services } from "../src/boot/services";
import { recordLessonEvent, toOutboxRow } from "../src/lib/learner";

describe("lesson sync", () => {
  it("converts each answer shape to the API format", () => {
    expect(toWireResponse({ option_ids: ["a", "c"] })).toEqual(["a", "c"]);
    expect(toWireResponse({ value: 7, unit: "m" })).toBe(7);
    expect(toWireResponse({ pairs: [{ left: "a", right: "b" }] })).toEqual(["a:b"]);
    expect(toWireResponse({ rows: [{ row: "a", columns: ["b", "c"] }] })).toEqual(["a:b", "a:c"]);
    expect(toWireResponse({ blanks: [{ blank: "a", key: "b" }] })).toEqual(["a:b"]);
    expect(toWireResponse({ order: ["b", "a"] })).toEqual(["b", "a"]);
    expect(toWireResponse(null)).toBeNull();
  });

  it("sends a check answer in the wire format and does not mark the scope in progress", async () => {
    const plan = { mode: "quick_check", topicId: "subject" } as LessonPlan;
    const event = { event_id: "event", type: "answer_submitted", occurred_at: "2026-01-01T00:00:00Z", tz: "UTC", payload: { topic_id: "topic", question_id: "q", context: "check", response: { value: 7, unit: null }, correct: true, attempt: 1, confidence: "sure", ms_to_answer: 0 } } as EventEnvelope;
    expect(toOutboxRow(event, plan).payload).toMatchObject({ context: "check", response: 7 });
    const put = vi.fn();
    const tx = { topic_status: { get: vi.fn(), put } };
    const s = { recordEnvelopes: async (_events: unknown, local: (tx: unknown) => Promise<void>) => local(tx), analytics: { track: vi.fn() } } as unknown as Services;
    await recordLessonEvent(s, { ...event, type: "lesson_started" } as EventEnvelope, plan);
    expect(put).not.toHaveBeenCalled();
  });
});
