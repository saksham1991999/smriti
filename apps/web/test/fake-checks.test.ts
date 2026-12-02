import { expect, it } from "vitest";
import type { Manifest } from "@smriti/content-schema";
import type { WireEvent } from "@smriti/app-core";
import { computeState, validateEvent, type FakeUser } from "../src/dev/fake-api/state";

it("replays placement marks and ignores check sessions when folding progress", () => {
  const at = "2026-10-30T10:00:00.000Z";
  const event = (type: string, payload: unknown) => ({ event_id: crypto.randomUUID(), type, payload, occurred_at: at, tz: "UTC" }) as WireEvent;
  const manifest = { subjects: [{ id: "subject", chapters: [{ id: "chapter", topics: ["topic"] }] }] } as Manifest;
  const user = { id: "user", isAnonymous: true, name: null, locale: "en", version: 1, entitlement: { plan: "free", pro_until: null }, events: [
    event("lesson_started", { topic_id: "subject", mode: "quick_check" }),
    event("lesson_completed", { topic_id: "subject", mode: "quick_check", xp: 1 }),
    event("placement_checked", { check_id: "one", subject_id: "subject", topic_ids: ["topic"] }),
    event("placement_checked", { check_id: "two", subject_id: "subject", topic_ids: [] }),
  ] } as FakeUser;
  const state = computeState(user, Date.parse(at), manifest);
  expect(state.topic_progress).toEqual([{ topic_id: "topic", status: "not_started", learned_via: null, percent: 0 }]);
  expect(state.streak?.today_qualified).toBe(false);
});

it("rejects structured answer objects that the API cannot accept", () => {
  const event = { event_id: crypto.randomUUID(), type: "answer_submitted", occurred_at: new Date().toISOString(), tz: "UTC", payload: { question_id: "q", context: "check", response: { value: 7 } } } as unknown as WireEvent;
  expect(validateEvent(event)).toBe("invalid_payload");
  expect(validateEvent({ ...event, payload: { ...event.payload, response: 7 } } as WireEvent)).toBeNull();
});
