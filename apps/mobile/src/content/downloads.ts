import { ApiError, unwrap, type ApiClient } from '@smriti/api-client';
import {
  ContentManager,
  canonicalJson,
  sha256Hex,
  type ContentManagerOptions,
  type FileStore,
  type KeyValueStore,
  type ManifestBundle,
  type Storage,
} from '@smriti/app-core';
import type { BundleEntry, Manifest } from '@smriti/content-schema/runtime';

import type { BundleMode, ChapterView, ContentLocale, ContentRepo, SubjectView } from './repo';

/**
 * Content on the device after install (TRD §3.2). The bundles are the manifest's, fetched and
 * verified by app-core's `ContentManager` (sha256 of canonical JSON, delta patches when offered,
 * LRU eviction of the unpinned rest). Seed-pack bundles ship in the build and are never fetched.
 * Downloaded bundles are handed to `ContentRepo`, so lessons and checks open them like seed ones.
 *
 * - `refresh()` (start, foreground, exam switch; online): `GET /v1/content/manifest` per locale,
 *   hash checked. Then the bundles on the device are brought up to it; one that fails keeps
 *   teaching from its older version (`ContentRepo.addOther`) and is tried again next time. Then the
 *   bundles the student needs first are cached: seed lessons with a newer version, and the current
 *   chapters. Content that needs a newer app (`min_app_version`) is left alone.
 * - On demand: a chapter on screen fetches its missing lessons (`ContentRepo.onMissing`).
 * - LRN-15: Pro students pin a chapter or subject (`plan`, `download`, `remove`).
 */

export const DOWNLOAD_MODES: readonly BundleMode[] = ['deep_dive', 'quick_revision', 'practice'];
const LOCALES: readonly ContentLocale[] = ['en', 'hi'];

export interface DownloadItem {
  id: string;
  locale: ContentLocale;
  path: string;
  hash: string;
  bytes: number;
  /** In the build's seed pack. */
  seed: boolean;
  /** Pinned on the device by an earlier download. */
  pinned: boolean;
}

export interface ChapterDownloadPlan {
  /** A chapter id, or a subject id for "All of {subject_name}". */
  scopeId: string;
  scope: 'chapter' | 'subject';
  items: DownloadItem[];
  /** Every bundle of the chapter, for "This chapter · {size} MB". */
  totalBytes: number;
  /** What a download would still fetch. */
  missingBytes: number;
  /** Topics with a Deep Dive, for "{n} lessons". */
  lessons: number;
  /**
   * `built_in`: everything ships in the seed pack. `downloaded`: everything else is pinned.
   * `partial` / `none`: something still needs fetching.
   */
  state: 'built_in' | 'downloaded' | 'partial' | 'none';
}

/** A chapter with bundles pinned on the device (ME-21's list). */
export interface DownloadedChapter {
  chapterId: string;
  chapter: string;
  subject: string;
  bytes: number;
  /** Every fetchable bundle of the chapter is pinned, as the LRN-15 sheet's Downloaded chip says. */
  complete: boolean;
}

/** What a manifest refresh did for one locale. */
export type RefreshOutcome = 'updated' | 'unchanged' | 'unpublished' | 'offline' | 'needs_app_update' | 'error';

export interface DownloadsOptions {
  repo: ContentRepo;
  storage: Pick<Storage, 'bundles' | 'asset_cache' | 'transaction'>;
  files: FileStore;
  /** Keeps the last published manifest per exam profile and locale, for offline starts. */
  kv: Pick<KeyValueStore, 'get' | 'set'>;
  fetch: ContentManagerOptions['fetch'];
  crypto: ContentManagerOptions['crypto'];
  clock: ContentManagerOptions['clock'];
  /** The content root on the CDN (TRD §8: `cdn.<domain>/c/`). The API's `base_url` wins once known. */
  contentBaseUrl: string;
  limitBytes: number;
  isOnline: () => boolean;
  /** This build's version (app.config `version`). A manifest or bundle needing a newer app is left alone. */
  appVersion?: string;
}

/** A published manifest as kept on the device. */
interface StoredManifest {
  hash: string;
  version: number | null;
  /** Bundle paths resolve against this; ends in `/`. */
  baseUrl: string;
  /** `free_rotating_chapters` from the same response (owner flag, changes without a publish). */
  rotating: string[];
  manifest: Manifest;
}

const storeKey = (exam: string, locale: ContentLocale) => `content.manifest.v1:${exam}:${locale}`;
const withSlash = (url: string) => (url ? `${url.replace(/\/+$/, '')}/` : '');

export class ContentDownloads {
  readonly manager: ContentManager;
  private readonly stored = new Map<string, StoredManifest>();
  private base: string;
  /** One manager task at a time: refresh, prefetch, on-demand and LRN-15 downloads share its manifest. */
  private queue: Promise<unknown> = Promise.resolve();
  private readonly wanted = new Set<string>();
  /** The exam profile of the last hydrate or refresh: the manifest in use. */
  private exam: string | null = null;

  constructor(private readonly o: DownloadsOptions) {
    this.base = withSlash(o.contentBaseUrl);
    this.manager = new ContentManager({
      storage: o.storage,
      files: o.files,
      fetch: o.fetch,
      crypto: o.crypto,
      clock: o.clock,
      cdnBaseUrl: o.contentBaseUrl,
      limitBytes: o.limitBytes,
      isOnline: o.isOnline,
    });
    o.repo.onMissing = (locale, entry, mode, topicId) => this.onDemand(locale, entry, mode, topicId);
  }

  /** Whether this build can download at all (a CDN is configured or the API named one). */
  configured(): boolean {
    return this.base.length > 0;
  }

  setLimitBytes(bytes: number): void {
    this.manager.setLimitBytes(bytes);
  }

  /** Resolves when every queued manager task has finished (tests, and callers that need it settled). */
  idle(): Promise<void> {
    return this.queue.then(() => undefined);
  }

  private serial<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private toManager(e: BundleEntry, locale: ContentLocale, kind?: string, base = this.base): ManifestBundle {
    return {
      bundle_id: e.id,
      hash: e.hash,
      bytes: e.size_bytes,
      url: base + e.path,
      ...(kind ? { kind } : {}),
      locale,
      patches: e.patches.map((p) => ({ from_hash: p.from_hash, url: base + p.path, bytes: p.size_bytes })),
    };
  }

  /** The manifest in use for a locale, by bundle id. */
  private entries(locale: ContentLocale, exam: string | null): Map<string, { e: BundleEntry; kind: string }> {
    const out = new Map<string, { e: BundleEntry; kind: string }>();
    for (const t of Object.values(this.o.repo.manifest(locale, exam).topics)) for (const [kind, e] of Object.entries(t?.bundles ?? {})) if (e) out.set(e.id, { e, kind });
    return out;
  }

  /** False when the bundle needs a newer app (a card type this build cannot show). */
  private fits(e: BundleEntry): boolean {
    return !needsNewerApp(e.min_app_version, this.o.appVersion);
  }

  /** Fetches one bundle (verified by the manager) and makes it readable. */
  private async fetchOne(locale: ContentLocale, e: BundleEntry, kind: string, pin = false): Promise<void> {
    this.manager.setManifest({ version: e.hash, bundles: [this.toManager(e, locale, kind)] });
    await this.manager.ensure(e.id, { pin });
    this.o.repo.addBundle(locale, e.path, await this.manager.open(e.id));
  }

  private onDemand(locale: ContentLocale, e: BundleEntry, mode: BundleMode, topicId: string): void {
    if (!this.configured() || !this.o.isOnline() || this.wanted.has(e.id) || !this.fits(e)) return;
    this.wanted.add(e.id);
    // A failure clears the mark, so the next look at the chapter tries again.
    void this.serial(async () => {
      // A refresh or an exam switch may have come first: fetch only what the manifest in use still
      // names, so an older entry never replaces a newer download.
      const now = this.o.repo.manifest(locale, this.exam).topics[topicId]?.bundles[mode];
      if (now?.hash === e.hash && !this.o.repo.hasCurrent(locale, e)) await this.fetchOne(locale, e, mode);
    })
      .catch(() => undefined)
      .finally(() => this.wanted.delete(e.id));
  }

  // ── Published manifests ───────────────────────────────────────────────────

  private apply(exam: string, locale: ContentLocale, s: StoredManifest): void {
    this.stored.set(storeKey(exam, locale), s);
    if (s.baseUrl) this.base = s.baseUrl;
    // The free list carries today's rotating free chapters (manifest schema: "added by the API").
    const free = [...new Set([...s.manifest.free.deep_dive_chapters, ...s.rotating])];
    this.o.repo.setPublished(locale, exam, { ...s.manifest, free: { ...s.manifest.free, deep_dive_chapters: free } }, s.baseUrl);
  }

  /** The manifest kept from an earlier session, if it is not in memory yet. */
  private async loadStored(exam: string, locale: ContentLocale): Promise<void> {
    if (this.stored.has(storeKey(exam, locale))) return;
    try {
      const raw = await this.o.kv.get(storeKey(exam, locale));
      if (raw) this.apply(exam, locale, JSON.parse(raw) as StoredManifest);
    } catch {
      // Unreadable: the seed pack serves until the next refresh.
    }
  }

  private async save(exam: string, locale: ContentLocale, s: StoredManifest): Promise<void> {
    await this.o.kv.set(storeKey(exam, locale), JSON.stringify(s));
    this.apply(exam, locale, s);
  }

  /**
   * Checks the server's manifest for each locale, then caches what the student needs first in
   * `locale`: seed lessons with a newer version and the current chapters (`currentChapters`).
   * `progress` is the local `topic_status` by topic id. Never throws; offline it does nothing.
   */
  async refresh(api: ApiClient, exam: string | null, locale: ContentLocale, progress: ReadonlyMap<string, { status: string }> = new Map()): Promise<Record<ContentLocale, RefreshOutcome>> {
    if (!exam || !this.o.isOnline()) return { en: 'offline', hi: 'offline' };
    return this.serial(async () => {
      this.exam = exam;
      const out = {} as Record<ContentLocale, RefreshOutcome>;
      for (const l of LOCALES) out[l] = await this.refreshManifest(api, exam, l).catch(() => 'error' as const);
      if (this.configured()) await this.prefetch(exam, locale, progress);
      return out;
    });
  }

  private async refreshManifest(api: ApiClient, exam: string, locale: ContentLocale): Promise<RefreshOutcome> {
    await this.loadStored(exam, locale);
    let ptr;
    try {
      ptr = await unwrap(api.GET('/v1/content/manifest', { params: { query: { exam, locale } } }));
    } catch (err) {
      return err instanceof ApiError && err.status === 404 ? 'unpublished' : 'error';
    }
    const key = storeKey(exam, locale);
    const rotating = [...ptr.free_rotating_chapters].sort();
    const stored = this.stored.get(key);
    let next: StoredManifest | null = null;
    if (!stored || !ptr.hash || stored.hash !== ptr.hash) {
      // Local APIs inline the manifest; a CDN deployment returns its url (5-minute cache).
      let body: unknown = ptr.manifest ?? null;
      if (!body && ptr.url) {
        const res = await this.o.fetch(ptr.url, { method: 'GET', headers: { Accept: 'application/json' } });
        if (!res.ok) return 'error';
        body = await res.json();
      }
      if (!isManifest(body, exam, locale)) return 'error';
      const hash = await sha256Hex(this.o.crypto, canonicalJson(body));
      if (ptr.hash && hash !== ptr.hash) return 'error';
      // Content for a newer app (a new card type) would leave this build stuck: keep the old manifest.
      if (needsNewerApp(body.min_app_version, this.o.appVersion)) return 'needs_app_update';
      if (stored?.hash !== hash) next = { hash, version: ptr.version, baseUrl: withSlash(ptr.base_url) || this.base, rotating, manifest: body };
    }
    if (next) await this.save(exam, locale, next);
    else if (stored && stored.rotating.join() !== rotating.join()) await this.save(exam, locale, { ...stored, rotating });
    if (this.stored.has(key)) await this.updateDevice(locale, exam);
    return next ? 'updated' : 'unchanged';
  }

  /**
   * Brings the bundles on the device up to the manifest in use (a patch when offered). Best
   * effort: a bundle that fails, or needs a newer app, keeps teaching from the version on the
   * device and is tried again at the next refresh, so one bad file never blocks a manifest.
   */
  private async updateDevice(locale: ContentLocale, exam: string): Promise<void> {
    await this.register(locale, exam);
    const entries = this.entries(locale, exam);
    for (const row of await this.o.storage.bundles.all()) {
      const found = entries.get(row.bundle_id);
      if (!found || found.e.hash === row.hash || !this.fits(found.e)) continue;
      if (!this.o.isOnline()) return;
      await this.fetchOne(locale, found.e, found.kind).catch(() => undefined);
    }
  }

  /** Caches the seed lessons that have a newer version, then the current chapters' bundles. */
  private async prefetch(exam: string, locale: ContentLocale, progress: ReadonlyMap<string, { status: string }>): Promise<void> {
    const m = this.o.repo.manifest(locale, exam);
    // Downloaded bundles are kept up to date by `updateDevice`.
    const onDevice = new Set((await this.o.storage.bundles.all()).map((r) => r.bundle_id));
    const wanted = (e: BundleEntry | undefined): e is BundleEntry => Boolean(e && !onDevice.has(e.id) && !this.o.repo.hasCurrent(locale, e) && this.fits(e));
    const want = new Map<string, { e: BundleEntry; kind: string }>();
    for (const t of Object.values(m.topics)) {
      for (const [kind, e] of Object.entries(t?.bundles ?? {})) if (wanted(e) && this.o.repo.has(locale, e)) want.set(e.id, { e, kind });
    }
    for (const c of currentChapters(this.o.repo.subjects(locale, exam), progress)) {
      for (const tp of c.topics) {
        for (const mode of DOWNLOAD_MODES) {
          const e = m.topics[tp.id]?.bundles[mode];
          if (wanted(e)) want.set(e.id, { e, kind: mode });
        }
      }
    }
    for (const { e, kind } of want.values()) {
      if (!this.o.isOnline()) return;
      // Best effort: what fails here is fetched on demand later.
      await this.fetchOne(locale, e, kind).catch(() => undefined);
    }
  }

  /**
   * Bundles saved in earlier sessions become readable: the manifest's version, or another version
   * of the same bundle, which teaches until the manifest's one arrives.
   */
  private async register(locale: ContentLocale, exam: string | null): Promise<number> {
    const entries = this.entries(locale, exam);
    // No manager manifest: `open` reads what is on the device and never fetches.
    this.manager.setManifest({ version: 'device', bundles: [] });
    let n = 0;
    for (const row of await this.o.storage.bundles.all()) {
      const e = entries.get(row.bundle_id)?.e;
      if (!e || this.o.repo.hasCurrent(locale, e)) continue;
      try {
        if (!(await this.o.files.exists(row.path))) continue;
        const json = await this.manager.open(row.bundle_id);
        if (row.hash === e.hash) this.o.repo.addBundle(locale, e.path, json);
        else this.o.repo.addOther(locale, e.id, row.hash, json);
        n += 1;
      } catch {
        // A damaged file: the next download fetches it again.
      }
    }
    return n;
  }

  /**
   * At start-up, with no network: the manifests kept from the last refresh replace the seed
   * pack's, and the bundles downloaded for them become readable again.
   */
  async hydrate(locales: readonly ContentLocale[], exam: string | null): Promise<number> {
    return this.serial(async () => {
      this.exam = exam;
      let n = 0;
      for (const l of locales) {
        if (exam) await this.loadStored(exam, l);
        n += await this.register(l, exam);
      }
      return n;
    });
  }

  // ── LRN-15 pinned downloads ───────────────────────────────────────────────

  async plan(scope: { id: string; kind: 'chapter' | 'subject'; chapters: readonly ChapterView[] }, locales: readonly ContentLocale[], exam: string | null): Promise<ChapterDownloadPlan> {
    const rows = new Map((await this.o.storage.bundles.all()).map((r) => [r.bundle_id, r]));
    const items: DownloadItem[] = [];
    let lessons = 0;
    for (const locale of locales) {
      const m = this.o.repo.manifest(locale, exam);
      for (const tp of scope.chapters.flatMap((c) => c.topics)) {
        const t = m.topics[tp.id];
        if (!t) continue;
        if (locale === locales[0] && t.bundles.deep_dive) lessons += 1;
        for (const mode of DOWNLOAD_MODES) {
          const e = t.bundles[mode];
          // A bundle for a newer app cannot be shown here, so it is not offered.
          if (!e || !this.fits(e)) continue;
          const row = rows.get(e.id);
          items.push({
            id: e.id,
            locale,
            path: e.path,
            hash: e.hash,
            bytes: e.size_bytes,
            seed: this.o.repo.inSeed(locale, e.path),
            pinned: Boolean(row && row.pinned && row.hash === e.hash),
          });
        }
      }
    }
    const fetchable = items.filter((i) => !i.seed);
    const missing = fetchable.filter((i) => !i.pinned);
    const state = fetchable.length === 0 ? 'built_in' : missing.length === 0 ? 'downloaded' : missing.length < fetchable.length ? 'partial' : 'none';
    return {
      scopeId: scope.id,
      scope: scope.kind,
      items,
      totalBytes: items.reduce((n, i) => n + i.bytes, 0),
      missingBytes: missing.reduce((n, i) => n + i.bytes, 0),
      lessons,
      state,
    };
  }

  /**
   * Fetches and pins every bundle the plan still needs, one after another, reporting the share
   * of bytes done. Throws `ContentError` (offline, download_failed, hash_mismatch, storage_full).
   */
  async download(plan: ChapterDownloadPlan, exam: string | null, onProgress: (fraction: number) => void, signal?: { cancelled: boolean }): Promise<void> {
    const todo = plan.items.filter((i) => !i.seed && !i.pinned);
    const total = todo.reduce((n, i) => n + i.bytes, 0) || 1;
    onProgress(0);
    await this.serial(async () => {
      const entries = new Map<string, { e: BundleEntry; kind: string }>();
      for (const locale of new Set(todo.map((i) => i.locale))) for (const [id, v] of this.entries(locale, exam)) entries.set(id, v);
      let done = 0;
      for (const item of todo) {
        if (signal?.cancelled) return;
        const found = entries.get(item.id);
        if (found) await this.fetchOne(item.locale, found.e, found.kind, true);
        done += item.bytes;
        onProgress(done / total);
      }
    });
  }

  /** "Remove download": the bundles stop being pinned and become ordinary cache (LRU evicts them). */
  async remove(plan: ChapterDownloadPlan): Promise<void> {
    for (const item of plan.items) if (!item.seed && item.pinned) await this.manager.pin(item.id, false);
  }

  usage() {
    return this.manager.usage();
  }

  /**
   * ME-21: the chapters with bundles pinned by an LRN-15 download, with the bytes those rows hold.
   * Seed-pack bundles are never downloads; a chapter shows once, across the locales asked for.
   */
  async downloadedChapters(locales: readonly ContentLocale[], exam: string | null): Promise<DownloadedChapter[]> {
    const rows = await this.o.storage.bundles.all();
    const pinned = new Map(rows.filter((r) => r.pinned && r.source !== 'seed').map((r) => [r.bundle_id, r]));
    const out = new Map<string, DownloadedChapter>();
    for (const locale of locales) {
      const manifest = this.o.repo.manifest(locale, exam);
      for (const s of this.o.repo.subjects(locale, exam)) {
        for (const c of s.chapters) {
          let bytes = 0;
          let fetchable = 0;
          let pinnedCount = 0;
          for (const tp of c.topics) {
            const t = manifest.topics[tp.id];
            if (!t) continue;
            for (const mode of DOWNLOAD_MODES) {
              const e = t.bundles[mode];
              // A bundle for a newer app cannot be shown here, so it is not counted (as in `plan`).
              if (!e || this.o.repo.inSeed(locale, e.path) || !this.fits(e)) continue;
              fetchable += 1;
              const row = pinned.get(e.id);
              if (row && row.hash === e.hash) {
                pinnedCount += 1;
                bytes += row.bytes;
              }
            }
          }
          if (pinnedCount === 0) continue;
          const prev = out.get(c.id);
          out.set(c.id, {
            chapterId: c.id,
            chapter: c.name,
            subject: s.name,
            bytes: (prev?.bytes ?? 0) + bytes,
            complete: fetchable > 0 && pinnedCount === fetchable && (prev?.complete ?? true),
          });
        }
      }
    }
    return [...out.values()];
  }
}

/**
 * The chapters to fetch first: each subject's first chapter that is not fully learned, and every
 * chapter with a topic in progress. The rest of the catalogue is fetched on demand.
 */
export function currentChapters(subjects: readonly SubjectView[], progress: ReadonlyMap<string, { status: string }>): ChapterView[] {
  const out = new Set<ChapterView>();
  for (const s of subjects) {
    const next = s.chapters.find((c) => c.topics.some((t) => progress.get(t.id)?.status !== 'learned'));
    if (next) out.add(next);
    for (const c of s.chapters) if (c.topics.some((t) => progress.get(t.id)?.status === 'in_progress')) out.add(c);
  }
  return [...out];
}

/**
 * Calls `onChange` when `read()` names another exam profile after a change in any of the stores
 * (onboarding's Goal step, a profile from sync), so the content for the new exam is fetched.
 */
export function onExamChange(read: () => string | null, stores: readonly { subscribe(listener: () => void): () => void }[], onChange: (exam: string | null) => void): () => void {
  let last = read();
  const check = () => {
    const next = read();
    if (next === last) return;
    last = next;
    onChange(next);
  };
  const offs = stores.map((s) => s.subscribe(check));
  return () => offs.forEach((off) => off());
}

/** True when `need` (a `min_app_version` such as "1.4.0") is above `have`, this app's version. */
export function needsNewerApp(need: string | undefined, have: string | undefined): boolean {
  if (!need || !have) return false;
  const a = need.split('.').map((x) => parseInt(x, 10) || 0);
  const b = have.split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return false;
}

/** Enough of `manifest@1` to trust it for this exam profile and locale. */
function isManifest(body: unknown, exam: string, locale: ContentLocale): body is Manifest {
  const m = body as Partial<Manifest> | null;
  return (
    typeof m === 'object' &&
    m !== null &&
    m.schema === 'manifest@1' &&
    m.exam_profile === exam &&
    m.locale === locale &&
    Array.isArray(m.subjects) &&
    typeof m.topics === 'object' &&
    m.topics !== null &&
    Array.isArray(m.free?.deep_dive_chapters)
  );
}

/** Megabytes with one decimal for sizes under 10 MB ("2.4 MB"), whole above. */
export function megabytesLabel(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  if (mb > 0 && mb < 0.1) return '0.1';
  return mb < 10 ? mb.toFixed(1) : String(Math.round(mb));
}
