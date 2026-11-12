import type { components } from '@smriti/api-client';
import { photoDoubtGate, type HttpResponse } from '@smriti/app-core';

import type { FeatureContext, FeatureModule, FeatureRequest } from './features';
import type { GuardianFakes } from './guardian';
import { json, raw } from './http';

type PhotoOut = components['schemas']['DoubtPhotoOut'];
type SimilarOut = components['schemas']['DoubtSimilarOut'];

/**
 * FAKE API, dev and test only (see ./server.ts): photo doubts (docs/contracts/photo-doubt.md),
 * typed against the generated `DoubtPhotoOut` and `DoubtSimilarOut`. The fake never looks at the
 * image: every upload "reads" as a question marked "[fake]", like the API's fake vision model.
 * The solve streams the tutor's events (`session`, `delta`, `chips`, `done`); hints first, then
 * the full solution after `reveal`. Similar questions are empty (the button hides) unless a test
 * puts ids in `similar`. The contract's gate runs first on every call: under 13
 * (`photo_doubt_not_for_age`), free (`pro_required`), and a minor without the guardian's
 * `uploads` scope (`guardian_consent_required`), all 403.
 */
export class PhotoDoubtFake implements FeatureModule {
  readonly photos = new Map<string, PhotoOut & { user: string }>();
  /** Test hook: the next upload answers with this status and reason. */
  nextRead: Pick<PhotoOut, 'status' | 'reason'> | null = null;
  /** Test hook: similar questions to serve. */
  similar: Omit<SimilarOut, 'photo_id'> = { concepts: [], question_ids: [] };

  constructor(
    private readonly ctx: FeatureContext,
    private readonly guardian: GuardianFakes,
  ) {}

  route(req: FeatureRequest): HttpResponse | null {
    if (!req.path.startsWith('/v1/ai/doubt-photos')) return null;
    const consent = this.guardian.myConsent(req.user);
    const block = photoDoubtGate({ isPro: req.user.entitlement.plan === 'pro', ageBand: consent.age_band ?? '13_17', consentScopes: consent.state === 'not_required' ? ['uploads'] : consent.scopes });
    if (block) return json(403, { type: block.code, title: block.code, status: 403, code: block.code, ...(block.scope ? { scope: block.scope } : {}) });
    if (req.method === 'POST' && req.path === '/v1/ai/doubt-photos') {
      const read = this.nextRead ?? { status: 'read' as const, reason: null };
      this.nextRead = null;
      const photo: PhotoOut = {
        id: `00000000-0000-7000-a000-${String(this.photos.size + 1).padStart(12, '0')}`,
        status: read.status,
        reason: read.reason ?? null,
        question_text: read.status === 'read' ? '[fake] The question in your photo' : null,
        subject: null,
        session_id: null,
        created_at: new Date(this.ctx.clock()).toISOString(),
      };
      this.photos.set(photo.id, { ...photo, user: req.user.id });
      return json(201, photo);
    }
    const m = /^\/v1\/ai\/doubt-photos\/([^/]+)\/(solve|similar)$/.exec(req.path);
    const photo = m ? this.photos.get(m[1]!) : undefined;
    if (!m || !photo || photo.user !== req.user.id) return json(404, { type: 'not_found', title: 'not_found', status: 404, code: 'not_found' });
    if (photo.status !== 'read' && photo.status !== 'solved') return json(409, { type: 'photo_not_read', title: 'photo_not_read', status: 409, code: 'photo_not_read' });
    if (m[2] === 'similar' && req.method === 'GET') return json(200, { photo_id: photo.id, ...this.similar } satisfies SimilarOut);
    if (m[2] !== 'solve' || req.method !== 'POST') return null;
    const reveal = req.body.reveal === true;
    const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    photo.status = 'solved';
    photo.session_id ??= `00000000-0000-7000-b000-${photo.id.slice(-12)}`;
    const text = reveal ? '[fake] The full solution, step by step.' : '[fake] A hint to start with.';
    return raw(
      200,
      sse('session', { session_id: photo.session_id, resumed: reveal }) + sse('delta', { text }) + (reveal ? '' : sse('chips', { items: [{ id: 'show_full_solution' }] })) + sse('done', { status: 'ok' }),
      'text/event-stream',
    );
  }
}
