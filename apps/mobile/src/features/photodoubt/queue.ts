import { Directory, File, Paths } from 'expo-file-system';

import type { PickedPhoto } from '../../platform/photos';
import type { SmritiApp } from '../../services/app';

/**
 * The photo doubt offline queue (tutor-social §A10 step 5): a photo taken offline waits in the
 * app's documents folder until the phone is online. Only the re-encoded JPEG is kept (no EXIF,
 * no location), and only for the learner who took it: sign-out clears it, and a photo of
 * another user is never sent.
 */
export interface QueuedPhoto {
  photo: PickedPhoto;
  exam: string | null;
  /** The upload's Idempotency-Key, kept so a send after a restart is still one upload. */
  key: string;
  /** Who took it. A queued photo of another user is deleted, never uploaded. */
  userId: string | null;
  createdAt: string;
  /** The picker's uri; `photo.uri` is the re-encoded copy, so the same pick is matched on this. */
  source?: string;
}

export const QUEUE_KEY = 'photo-doubt.queue.v1';

/** Copies a file into the documents folder (the OS may clear the cache folder). */
export type CopyPhoto = (fromUri: string, name: string) => string;

export const copyToDocuments: CopyPhoto = (fromUri, name) => {
  const dir = new Directory(Paths.document, 'photo-doubt-queue');
  dir.create({ intermediates: true, idempotent: true });
  const to = new File(dir, name);
  if (to.exists) to.delete();
  new File(fromUri).copy(to);
  return to.uri;
};

const deleteFile = (uri: string) => {
  try {
    const f = new File(uri);
    if (f.exists) f.delete();
  } catch {
    // Already gone.
  }
};

// ponytail: one queued photo at a time (the screen holds one doubt); a list if students ask for more.
export async function queuedPhoto(app: SmritiApp): Promise<QueuedPhoto | null> {
  try {
    const raw = await app.deps.stores.kv.get(QUEUE_KEY);
    return raw ? (JSON.parse(raw) as QueuedPhoto) : null;
  } catch {
    return null;
  }
}

/** Keeps the re-encoded copy of `photo` (photos.ts `prepare`), never the picker's original file. */
export async function queuePhoto(app: SmritiApp, photo: PickedPhoto, key: string, copy: CopyPhoto = copyToDocuments): Promise<QueuedPhoto | null> {
  const prev = await queuedPhoto(app);
  // The restore flow passes the already-copied photo back in, so match its copy too.
  if (prev && (prev.source === photo.uri || prev.photo.uri === photo.uri)) return prev;
  if (prev) deleteFile(prev.photo.uri);
  if (!app.deps.photos) return null;
  const prepared = await app.deps.photos.prepare(photo);
  let uri: string;
  try {
    uri = copy(prepared.uri, `${key}.jpg`);
  } finally {
    prepared.cleanup();
  }
  const q: QueuedPhoto = { photo: { ...photo, uri, mimeType: 'image/jpeg' }, exam: app.examProfileId(), key, userId: app.store.getState().session.userId ?? null, createdAt: new Date(app.now()).toISOString(), source: photo.uri };
  await app.deps.stores.kv.set(QUEUE_KEY, JSON.stringify(q));
  return q;
}

export async function clearQueuedPhoto(app: Pick<SmritiApp, 'deps'>): Promise<void> {
  try {
    const raw = await app.deps.stores.kv.get(QUEUE_KEY);
    if (raw) deleteFile((JSON.parse(raw) as QueuedPhoto).photo.uri);
  } catch {
    // A broken entry is removed below.
  }
  await app.deps.stores.kv.delete(QUEUE_KEY);
}
