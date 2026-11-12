/**
 * Photo doubts on the web (AI-16 to AI-19, docs/contracts/photo-doubt.md): app-core's
 * `PhotoDoubtPort` on the generated client, and the photo itself prepared in the browser. A canvas
 * re-encode to JPEG drops every EXIF field (location, device), scales the long edge to 2048 px at
 * most and keeps the file under the 4 MiB the server accepts.
 */
import { streamPhotoDoubtSolve, unwrap, uploadDoubtPhoto, type ApiClient } from "@smriti/api-client";
import type { DoubtSimilarWire, DoubtStreamEvent, PhotoDoubtPort, Storage } from "@smriti/app-core";

export const MAX_EDGE = 2048;
export const MAX_BYTES = 4 * 1024 * 1024;

export function photoDoubtPort(client: ApiClient, exam: string | null): PhotoDoubtPort<Blob, AbortSignal> {
  return {
    upload: (photo, key) => uploadDoubtPhoto(client, photo, key, exam),
    // The signal aborts the stream when the screen closes (PhotoDoubtSession.dispose).
    solveStream: (photoId, body, signal) => streamPhotoDoubtSolve(client, photoId, body, signal ? { signal } : undefined) as AsyncIterable<DoubtStreamEvent>,
    similar: async (photoId) =>
      (await unwrap(client.GET("/v1/ai/doubt-photos/{photo_id}/similar", { params: { path: { photo_id: photoId } } }), client)) as DoubtSimilarWire,
  };
}

/** The size that fits `max` on the long edge, never larger than the original. */
export function fitLongEdge(width: number, height: number, max = MAX_EDGE): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height, 1));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export class PhotoError extends Error {
  constructor(readonly code: "not_image" | "photo_too_large") {
    super(code);
  }
}

/**
 * A picked, pasted or dropped file as the JPEG to upload. `createImageBitmap` applies the EXIF
 * rotation, and the canvas copy carries no metadata. Lower qualities are tried before giving up.
 */
export async function prepareWebPhoto(file: Blob): Promise<Blob> {
  if (!/^image\//.test(file.type)) throw new PhotoError("not_image");
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new PhotoError("not_image");
  }
  const size = fitLongEdge(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new PhotoError("not_image");
  ctx.drawImage(bitmap, 0, 0, size.width, size.height);
  bitmap.close();
  return toJpeg(canvas);
}

async function toJpeg(canvas: HTMLCanvasElement): Promise<Blob> {
  for (const quality of [0.85, 0.7, 0.5]) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (blob && blob.size > 0 && blob.size <= MAX_BYTES) return blob;
  }
  throw new PhotoError("photo_too_large");
}

// ── AI-17 crop and rotate ────────────────────────────────────────────────────

/** A crop box as fractions (0 to 1) of the turned photo. */
export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The size of a `width` × `height` image after `turns` quarter turns clockwise. */
export const turnedSize = (width: number, height: number, turns: number) => (turns % 2 ? { width: height, height: width } : { width, height });

/** Draws `img` turned `turns` quarter turns clockwise into a box of the turned size, at the context's current transform. */
export function drawTurned(ctx: CanvasRenderingContext2D, img: ImageBitmap, turns: number) {
  const out = turnedSize(img.width, img.height, turns);
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((turns * Math.PI) / 2);
  ctx.drawImage(img, -img.width / 2, -img.height / 2);
}

/** [Use photo]: the prepared photo turned, then cut to `rect`, as the JPEG to upload (no EXIF, as before). */
export async function cropPhoto(photo: Blob, turns: number, rect: CropRect): Promise<Blob> {
  const bitmap = await createImageBitmap(photo);
  const full = turnedSize(bitmap.width, bitmap.height, turns);
  const sx = Math.round(rect.x * full.width);
  const sy = Math.round(rect.y * full.height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(rect.w * full.width));
  canvas.height = Math.max(1, Math.round(rect.h * full.height));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new PhotoError("not_image");
  ctx.translate(-sx, -sy);
  drawTurned(ctx, bitmap, turns);
  bitmap.close();
  return toJpeg(canvas);
}

// ── Offline queue (tutor-social §A10 step 5) ────────────────────────────────

/**
 * A photo used while offline waits in this browser's device database (the `session_state` table,
 * which sign-out wipes) until the network is back. Only the cropped, re-encoded JPEG is kept, with
 * the upload's Idempotency-Key, so a send after a reload is still one upload. A photo another
 * learner took is deleted, never sent.
 */
export interface QueuedPhoto {
  photo: Blob;
  key: string;
  userId: string | null;
  createdAt: string;
}

const QUEUE_KEY = "photo-doubt.queue.v1";
type QueueStore = Pick<Storage, "session_state">;

// ponytail: one queued photo at a time (the screen holds one doubt), as on mobile; a list if students ask for more.
export async function queuedPhoto(storage: QueueStore): Promise<QueuedPhoto | null> {
  const row = await storage.session_state.get(QUEUE_KEY).catch(() => undefined);
  const q = row?.data as unknown as QueuedPhoto | undefined;
  return q && q.photo instanceof Blob && typeof q.key === "string" ? q : null;
}

export function queuePhoto(storage: QueueStore, q: QueuedPhoto): Promise<void> {
  // IndexedDB keeps the Blob itself (structured clone), so no base64 copy in localStorage.
  return storage.session_state.put({ key: QUEUE_KEY, data: q as never, updated_at: q.createdAt });
}

export const clearQueuedPhoto = (storage: QueueStore) => storage.session_state.delete(QUEUE_KEY).catch(() => undefined);
