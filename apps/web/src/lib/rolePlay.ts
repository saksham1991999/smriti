/**
 * AI-21 role play on the web: lesson-core's `RolePlayPort` on the generated client
 * (`/v1/roleplay/chats`, docs/contracts/roleplay.md), and the device-side "to revisit" mark on the
 * lesson's progress row (learn §7.9: a role play skipped offline or at a cap is worth coming back to).
 */
import { unwrap, type ApiClient } from "@smriti/api-client";
import type { LessonProgressRow, StorageTables } from "@smriti/app-core";
import type { RolePlayChatWire, RolePlayPort, RolePlayTurnWire } from "@smriti/lesson-core";

export function rolePlayPort(client: ApiClient): RolePlayPort {
  return {
    start: async (cardId, locale) => (await unwrap(client.POST("/v1/roleplay/chats", { body: { card_id: cardId, locale } }), client)) as RolePlayChatWire,
    turn: async (sessionId, input) =>
      (await unwrap(client.POST("/v1/roleplay/chats/{session_id}/turns", { params: { path: { session_id: sessionId } }, body: input }), client)) as RolePlayTurnWire,
    wrapUp: async (sessionId) =>
      (await unwrap(client.POST("/v1/roleplay/chats/{session_id}/wrap-up", { params: { path: { session_id: sessionId } } }), client)) as RolePlayChatWire,
  };
}

/** The lesson progress row with the cards to revisit (an extra field; the row is device-only). */
export type ProgressWithRevisit = LessonProgressRow & { revisit_card_ids?: string[] };

/** AI-21 is not for under-10s (the server answers 403 roleplay_not_for_age): the card shows as before. */
export const offersRolePlay = (ageBand: string | null | undefined): boolean => ageBand !== "u10";

/** Adds `cardId` to the topic's "to revisit" list. A row that does not exist yet is created. */
export async function markRevisit(
  storage: Pick<StorageTables, "lesson_progress">,
  p: { topicId: string; mode: LessonProgressRow["mode"]; bundleHash: string; cardId: string },
): Promise<void> {
  const prev = (await storage.lesson_progress.get(`${p.topicId}|${p.mode}`)) as ProgressWithRevisit | undefined;
  const ids = prev?.revisit_card_ids ?? [];
  if (ids.includes(p.cardId)) return;
  const row: ProgressWithRevisit = {
    topic_id: p.topicId,
    mode: p.mode,
    bundle_hash: prev?.bundle_hash ?? p.bundleHash,
    last_card_index: prev?.last_card_index ?? 0,
    cards_seen: prev?.cards_seen ?? 0,
    bites_completed: prev?.bites_completed ?? [],
    best_score: prev?.best_score ?? null,
    completed_at: prev?.completed_at ?? null,
    updated_at: new Date().toISOString(),
    revisit_card_ids: [...ids, p.cardId],
  };
  await storage.lesson_progress.put(row);
}
