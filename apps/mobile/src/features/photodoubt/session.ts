import { streamPhotoDoubtSolve } from '@smriti/api-client';
import type { PhotoDoubtPort } from '@smriti/app-core';

import type { PickedPhoto } from '../../platform/photos';
import type { SmritiApp } from '../../services/app';
import { readPhotoDoubt, similarPhotoQuestions } from '../../services/tutor';

/**
 * app-core's `PhotoDoubtPort` on the app's photo upload (`readPhotoDoubt`: re-encoded JPEG, no
 * EXIF, raw body with the Idempotency-Key), the solve stream and the similar questions.
 */
export function photoDoubtPort(app: SmritiApp): PhotoDoubtPort<PickedPhoto, AbortSignal> {
  return {
    upload: (photo, key) => readPhotoDoubt(app, photo, key),
    async *solveStream(photoId, body, signal) {
      await app.ensureSession();
      yield* streamPhotoDoubtSolve(app.api, photoId, body, { ...(app.deps.streamFetch ? { fetch: app.deps.streamFetch } : {}), ...(signal ? { signal } : {}) });
    },
    similar: (photoId) => similarPhotoQuestions(app, photoId),
  };
}
