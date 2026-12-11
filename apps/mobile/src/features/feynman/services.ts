import type { components } from '@smriti/api-client';

import type { SmritiApp } from '../../services/app';

export type FeynmanOut = components['schemas']['FeynmanOut'];
export type Band = 'needs_work' | 'getting_there' | 'clear';

/** The concept a topic's explain-back is about: the first concept its lesson cards teach. */
export function conceptFor(app: SmritiApp, topicId: string): string | null {
  const locale = app.ui.getState().locale;
  const exam = app.examProfileId();
  for (const mode of ['deep_dive', 'quick_revision'] as const) {
    const b = app.deps.content.load(locale, topicId, mode, exam);
    for (const card of (b?.bundle.cards ?? []) as unknown as { concepts?: string[] }[]) {
      if (card.concepts?.[0]) return card.concepts[0];
    }
  }
  return null;
}

/** AI-11's band for a 0–100 score, from `feynman.bands` (lower bounds). */
export function bandOf(app: SmritiApp, score: number): Band {
  const b = (app.flags.get('feynman.bands') as { getting_there: number; clear: number } | null) ?? { getting_there: 40, clear: 70 };
  return score >= b.clear ? 'clear' : score >= b.getting_there ? 'getting_there' : 'needs_work';
}

export function wordCount(text: string): number {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}

export type FeynmanResult =
  | { kind: 'graded'; out: FeynmanOut }
  | { kind: 'offline' }
  | { kind: 'unavailable' }
  | { kind: 'limit' }
  | { kind: 'refused'; crisis: boolean; helplines: Record<string, unknown>[] };

const PENDING_KEY = 'feynman.pending.v1';

/** The ids of an attempt the server has not answered. A retry sends them again, so the server replays it. */
type PendingAttempt = { fingerprint: string; clientAttemptId: string; idempotencyKey: string };

/** FNV-1a of the attempt, so the student's text is not kept on the device once it is sent. */
function fingerprint(conceptId: string, explanation: string, input: 'text' | 'voice', followUpOf: string | null): string {
  let h = 0x811c9dc5;
  for (const ch of `${conceptId}\u0000${input}\u0000${followUpOf ?? ''}\u0000${explanation}`) h = Math.imul(h ^ ch.codePointAt(0)!, 0x01000193) >>> 0;
  return h.toString(16);
}

async function pendingAttempt(app: SmritiApp, fp: string): Promise<PendingAttempt> {
  const saved = JSON.parse((await app.deps.stores.kv.get(PENDING_KEY)) ?? 'null') as PendingAttempt | null;
  if (saved?.fingerprint === fp) return saved;
  const fresh = { fingerprint: fp, clientAttemptId: app.newId(), idempotencyKey: app.newId() };
  await app.deps.stores.kv.set(PENDING_KEY, JSON.stringify(fresh));
  return fresh;
}

/**
 * `POST /v1/feynman/attempts`. The explanation is sent to be graded and never to analytics (AGENTS
 * rule 6); the analytics events carry only bands and counts. A lost response, a 409 and a 5xx keep
 * the ids, so the next submit of the same text is replayed, not graded twice.
 */
export async function submitExplanation(app: SmritiApp, conceptId: string, explanation: string, input: 'text' | 'voice', followUpOf: string | null = null): Promise<FeynmanResult> {
  if (!app.deps.network.isOnline()) return { kind: 'offline' };
  await app.ensureSession();
  const pending = await pendingAttempt(app, fingerprint(conceptId, explanation, input, followUpOf));
  const res = await app.api
    .POST('/v1/feynman/attempts', { body: { client_attempt_id: pending.clientAttemptId, concept_id: conceptId, explanation, input_mode: input, follow_up_of: followUpOf }, headers: { 'Idempotency-Key': pending.idempotencyKey } })
    .catch(() => null);
  if (!res) return { kind: 'offline' };
  if (res.response.status !== 409 && res.response.status < 500) await app.deps.stores.kv.delete(PENDING_KEY);
  if (res.data) return res.data.status === 'graded' ? { kind: 'graded', out: res.data } : { kind: 'refused', crisis: false, helplines: [] };
  if (res.response.status === 429) return { kind: 'limit' };
  // 422 feynman_safety: the API's crisis or refusal answer, with the helplines to show (AI-08).
  const problem = res.error as unknown as { code?: string; kind?: string; helplines?: Record<string, unknown>[] } | undefined;
  if (res.response.status === 422 && problem?.code === 'feynman_safety') return { kind: 'refused', crisis: problem.kind === 'crisis', helplines: problem.helplines ?? [] };
  return { kind: 'unavailable' };
}
