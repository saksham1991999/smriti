import { ApiError, streamPhotoDoubtSolve, unwrap, type Schemas, type TutorStreamEvent } from '@smriti/api-client';

import type { PickedPhoto } from '../platform/photos';
import type { SmritiApp } from './app';

/**
 * The tutor's other screens: history (AI-09), feedback (AI-05), save as flashcard (AI-04) and
 * photo doubts (AI-16 to AI-18). Chat and streaming are in `practice.ts`.
 */
export type TutorSessionSummary = Schemas['smriti_api__schemas__tutor__SessionSummary'];
export type FeedbackReason = NonNullable<Schemas['FeedbackIn']['reasons']>[number];
export const FEEDBACK_REASONS: FeedbackReason[] = ['wrong', 'confusing', 'too_long', 'didnt_answer', 'wrong_language', 'not_suitable'];

export async function listTutorSessions(app: SmritiApp): Promise<TutorSessionSummary[]> {
  await app.ensureSession();
  return unwrap(app.api.GET('/v1/tutor/sessions', { params: { query: { limit: 50 } } }));
}

export async function fetchTutorSession(app: SmritiApp, id: string): Promise<Schemas['TutorSession']> {
  await app.ensureSession();
  return unwrap(app.api.GET('/v1/tutor/sessions/{session_id}', { params: { path: { session_id: id } } }));
}

export async function deleteTutorSession(app: SmritiApp, id: string): Promise<void> {
  await app.ensureSession();
  const r = await app.api.DELETE('/v1/tutor/sessions/{session_id}', { params: { path: { session_id: id } } });
  if (r.error && r.response.status !== 404) await unwrap(Promise.resolve(r));
}

/** AI-05: thumbs up, or thumbs down with reasons (no free text, by design). */
export async function tutorFeedback(app: SmritiApp, messageId: string, rating: 'up' | 'down', reasons: FeedbackReason[] = []): Promise<Schemas['FeedbackOut']> {
  await app.ensureSession();
  return unwrap(app.api.POST('/v1/tutor/messages/{message_id}/feedback', { params: { path: { message_id: messageId } }, body: { rating, reasons } }));
}

const TUTOR_DECK_KEY = 'tutor-deck-id';
const CARD_MAX = 4000;

/**
 * AI-04: the question and the tutor's answer become a card in the student's "From the tutor"
 * deck, through the outbox (`deck_card_upserted`), so it works offline and syncs later.
 */
export async function saveTutorCard(app: SmritiApp, front: string, back: string): Promise<{ cardId: string; online: boolean }> {
  let deckId = await app.deps.stores.kv.get(TUTOR_DECK_KEY);
  if (!deckId) {
    deckId = app.newId();
    await app.deps.stores.kv.set(TUTOR_DECK_KEY, deckId);
  }
  const cardId = app.newId();
  await app.record('deck_card_upserted', { user_card_id: cardId, deck_id: deckId, front: front.slice(0, CARD_MAX), back: back.slice(0, CARD_MAX) });
  return { cardId, online: app.deps.network.isOnline() };
}

// ── Photo doubts (AI-16 to AI-18) ─────────────────────────────────────────────

export type PhotoDoubtResult = Schemas['DoubtPhotoOut'];
export type PhotoSimilar = Schemas['DoubtSimilarOut'];

/** Re-encode before upload so the original file and its metadata are never sent. */
export async function readPhotoDoubt(app: SmritiApp, photo: PickedPhoto, key: string): Promise<PhotoDoubtResult> {
  if (!app.deps.photos || !app.deps.photoUploadFetch) throw new Error('Photo upload unavailable');
  await app.ensureSession();
  const consent = await unwrap(app.api.GET('/v1/guardian/consent'));
  if (consent.age_band !== '18p' && !(consent.scopes.includes('account') && consent.scopes.includes('uploads'))) {
    throw new ApiError({ type: 'guardian_consent_required', title: 'Consent required', status: 403, code: 'guardian_consent_required' });
  }
  const token = await app.auth.getAccessToken();
  if (!token) throw new Error('No session');
  const prepared = await app.deps.photos.prepare(photo);
  try {
    const exam = app.examProfileId();
    const query = exam ? `?${new URLSearchParams({ exam }).toString()}` : '';
    const response = await app.deps.photoUploadFetch(`${app.deps.env.API_BASE_URL.replace(/\/$/, '')}/v1/ai/doubt-photos${query}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'image/jpeg',
        'Idempotency-Key': key,
        'X-App-Variant': app.deps.variant.id,
        'X-Device-Id': app.deps.deviceId,
        'X-Platform': app.deps.platform,
      },
      body: prepared.body,
    });
    const body: unknown = response.ok ? await response.json() : await response.json().catch(() => undefined);
    if (!response.ok) throw ApiError.from(response, body);
    return body as PhotoDoubtResult;
  } finally {
    prepared.cleanup();
  }
}

export async function similarPhotoQuestions(app: SmritiApp, photoId: string): Promise<PhotoSimilar> {
  await app.ensureSession();
  return unwrap(app.api.GET('/v1/ai/doubt-photos/{photo_id}/similar', { params: { path: { photo_id: photoId } } }));
}

/** Start or continue the photo's hints-first solution. */
export async function solvePhotoDoubt(
  app: SmritiApp,
  photoId: string,
  question: string,
  reveal: boolean,
  message: string,
  messageId: string,
  onEvent: (event: TutorStreamEvent) => void,
): Promise<void> {
  await app.ensureSession();
  const stream = streamPhotoDoubtSolve(app.api, photoId, {
    client_message_id: messageId, input: 'typed', text: message, question_text: question,
    reveal, exam: app.examProfileId(),
  }, app.deps.streamFetch ? { fetch: app.deps.streamFetch } : undefined);
  for await (const event of stream) onEvent(event);
}
