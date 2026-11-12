import type { RolePlayPort } from '@smriti/lesson-core';

import { unwrap } from '../../services/api';
import type { SmritiApp } from '../../services/app';

/** lesson-core's `RolePlayPort` on api-client (docs/contracts/roleplay.md). */
export function rolePlayPort(app: SmritiApp): RolePlayPort {
  const path = (session_id: string) => ({ params: { path: { session_id } } });
  return {
    start: (cardId, locale) => unwrap(app.api.POST('/v1/roleplay/chats', { body: { card_id: cardId, locale } })),
    turn: (id, input) => unwrap(app.api.POST('/v1/roleplay/chats/{session_id}/turns', { ...path(id), body: input })),
    wrapUp: (id) => unwrap(app.api.POST('/v1/roleplay/chats/{session_id}/wrap-up', path(id))),
  };
}

/** Cleared on sign-out (SmritiApp.signOut): the marks belong to the learner who made them. */
export const REVISIT_KEY = 'lesson.revisit.v1';

/**
 * Cards marked "to revisit" (tutor-social §A11 rules 7 and 8): a role play skipped offline or at a
 * daily cap. `lesson_progress` has no column for it yet, so the ids live in the device's key-value
 * store, newest last.
 */
export async function revisitCards(app: SmritiApp): Promise<string[]> {
  try {
    return JSON.parse((await app.deps.stores.kv.get(REVISIT_KEY)) ?? '[]') as string[];
  } catch {
    return [];
  }
}

export async function markRevisit(app: SmritiApp, cardId: string): Promise<void> {
  const ids = (await revisitCards(app)).filter((id) => id !== cardId);
  await app.deps.stores.kv.set(REVISIT_KEY, JSON.stringify([...ids, cardId]));
}
