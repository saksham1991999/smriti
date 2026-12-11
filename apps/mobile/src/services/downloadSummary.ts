import { LABS } from '../content/labs';
import { type DownloadedChapter, megabytesLabel } from '../content/downloads';
import type { SmritiApp } from './app';
import { simCache, type CachedLab } from './labs';

/** Everything ME-21 shows, from what is really on the device. Null when this build cannot download. */
export interface DownloadSummary {
  /** Every bundle and cached asset, for "{used} of {limit} used by {brand}". */
  used: number;
  limit: number;
  /** Unpinned bundles and assets: lessons opened once, evicted first (LRU). */
  autoBytes: number;
  chapters: DownloadedChapter[];
  labs: CachedLab[];
}

/** `2.4 MB` / `120 MB`, the LRN-15 sheet's format. */
export const mb = (bytes: number): string => `${megabytesLabel(bytes)} MB`;

/** ME-21's data: pinned downloads by chapter, cached labs, and the storage they use. */
export async function downloadSummary(app: SmritiApp): Promise<DownloadSummary | null> {
  const downloads = app.deps.downloads;
  if (!downloads || !downloads.configured()) return null;
  const both = app.ui.getState().downloadBothLanguages;
  const locales: readonly ('en' | 'hi')[] = both ? ['en', 'hi'] : [app.ui.getState().locale];
  const usage = await downloads.usage();
  const [chapters, labs] = await Promise.all([downloads.downloadedChapters(locales, app.examProfileId()), simCache(app).cached(LABS)]);
  // Labs live in SimCache files, not in the download manager's usage.
  return { used: usage.totalBytes + labs.reduce((n, l) => n + l.bytes, 0), limit: usage.limitBytes, autoBytes: Math.max(0, usage.totalBytes - usage.pinnedBytes), chapters, labs };
}
