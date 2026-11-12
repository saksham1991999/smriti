import type { ActivityBundle, ActivityEntry, BundleEntry, Manifest, TopicEntry, TypedBundle } from '@smriti/content-schema/runtime';
import type { ImageSourcePropType } from 'react-native';

import type { SeedPackFiles } from '../seed/types';

export type ContentLocale = 'en' | 'hi';
export type BundleMode = 'deep_dive' | 'quick_revision' | 'practice';

export interface TopicView {
  id: string;
  name: string;
  chapterId: string;
  sort: number;
  depth: Record<string, number>;
  hasDeepDive: boolean;
  hasQuickRevision: boolean;
  freeDeepDive: boolean;
  /** Estimated minutes for one bite, from the bundle when it is on the device. */
  minutes: number | null;
}

export interface ChapterView {
  id: string;
  name: string;
  subjectId: string;
  /** The manifest's unit id (manifest@1 has no unit names, so LRN-01 shows no unit headers yet). */
  unitId: string;
  free: boolean;
  topics: TopicView[];
}

export interface SubjectView {
  id: string;
  name: string;
  colorFamily: string;
  /**
   * Unit names (content-schema `SubjectFile.units`, localised). manifest@1 does not carry them
   * yet, so this is empty and LRN-01 shows no unit headers until the publisher adds them.
   */
  units?: { id: string; name: string }[];
  chapters: ChapterView[];
}

export interface LoadedBundle {
  bundle: TypedBundle;
  /** The content hash, sent as `bundle_version` (sync contract). */
  hash: string;
  examDepth: Record<string, number> | null;
}

/**
 * Lessons on the device. The seed pack (TRD §3.2) is bundled with the build, so the first
 * lesson works offline on first launch. `ContentDownloads` adds the server's manifest
 * (`GET /v1/content/manifest`) and the bundles it fetches through app-core's ContentManager.
 * Manifests are `manifest@1` from tools/content-publish; bundle paths are content-addressed, so a
 * seed bundle and a downloaded one with the same path are the same file.
 */
export class ContentRepo {
  /** Bundles downloaded after install, by manifest path; filled by `ContentDownloads`. */
  private readonly downloaded: Record<ContentLocale, Map<string, unknown>> = { en: new Map(), hi: new Map() };
  /** Published manifests from the API, by `exam|locale`, with the URL their files resolve against. */
  private readonly published = new Map<string, { manifest: Manifest; baseUrl: string }>();
  /** Seed bundles by id, so a seed lesson still opens while its newer published version downloads. */
  private readonly seedById: Record<ContentLocale, Map<string, { path: string; hash: string }>>;
  /** Downloaded bundles whose version is not the manifest's (an update failed or is pending), by id. */
  private readonly other: Record<ContentLocale, Map<string, { hash: string; json: unknown }>> = { en: new Map(), hi: new Map() };
  private assetBase = '';

  /** Told when `available()` finds a bundle missing, so `ContentDownloads` fetches it on demand. */
  onMissing: ((locale: ContentLocale, entry: BundleEntry, mode: BundleMode, topicId: string) => void) | null = null;

  constructor(private readonly packs: Record<ContentLocale, SeedPackFiles>) {
    const byId = (l: ContentLocale) => new Map(packs[l].pack.bundles.map((b) => [b.id, { path: b.path, hash: b.hash }]));
    this.seedById = { en: byId('en'), hi: byId('hi') };
  }

  /** A downloaded bundle becomes readable like a seed one (manifest paths are content-addressed). */
  addBundle(locale: ContentLocale, path: string, json: unknown): void {
    this.downloaded[locale].set(path, json);
  }

  removeBundle(locale: ContentLocale, path: string): void {
    this.downloaded[locale].delete(path);
  }

  /** A downloaded version the manifest no longer names: it still teaches until the manifest's arrives. */
  addOther(locale: ContentLocale, id: string, hash: string, json: unknown): void {
    this.other[locale].set(id, { hash, json });
  }

  /** The server's manifest for an exam profile replaces the seed pack's from now on. */
  setPublished(locale: ContentLocale, examProfileId: string, manifest: Manifest, baseUrl: string): void {
    this.published.set(`${examProfileId}|${locale}`, { manifest, baseUrl });
    if (baseUrl) this.assetBase = baseUrl;
  }

  /** Shipped in the build's seed pack: always on the device, never downloaded or removed. */
  inSeed(locale: ContentLocale, path: string): boolean {
    return Boolean(this.packs[locale].bundles[path]);
  }

  /** This exact version is on the device. */
  hasCurrent(locale: ContentLocale, entry: BundleEntry): boolean {
    return this.inSeed(locale, entry.path) || this.downloaded[locale].has(entry.path);
  }

  /** Some version is on the device: this one, another downloaded one, or the seed pack's. */
  has(locale: ContentLocale, entry: BundleEntry): boolean {
    return this.hasCurrent(locale, entry) || this.other[locale].has(entry.id) || this.seedById[locale].has(entry.id);
  }

  /** Whether a topic's bundle for a mode is on the device (LRN-02 "Needs internet" chips). */
  available(locale: ContentLocale, topicId: string, mode: BundleMode, examProfileId?: string | null): boolean {
    const entry = this.manifest(locale, examProfileId).topics[topicId]?.bundles[mode];
    if (!entry) return false;
    if (this.has(locale, entry)) return true;
    // The chapter on screen asks for its lessons: fetch them on demand (TRD §3.2).
    this.onMissing?.(locale, entry, mode, topicId);
    return false;
  }

  /** The bundle and the hash of the version read (another version's own hash when it is not this one). */
  private read(locale: ContentLocale, entry: BundleEntry): { bundle: TypedBundle; hash: string } | null {
    const seed = this.packs[locale].bundles;
    const loader = seed[entry.path];
    if (loader) return { bundle: loader() as TypedBundle, hash: entry.hash };
    const got = this.downloaded[locale].get(entry.path);
    if (got) return { bundle: got as TypedBundle, hash: entry.hash };
    const other = this.other[locale].get(entry.id);
    if (other) return { bundle: other.json as TypedBundle, hash: other.hash };
    const older = this.seedById[locale].get(entry.id);
    const load = older && seed[older.path];
    return older && load ? { bundle: load() as TypedBundle, hash: older.hash } : null;
  }

  isFixture(locale: ContentLocale): boolean {
    return this.packs[locale].pack.fixture === true;
  }

  /**
   * The manifest for an exam profile: the published one once downloaded, else the seed pack's
   * (falling back to its first one in dev seed packs).
   */
  manifest(locale: ContentLocale, examProfileId?: string | null): Manifest {
    const published = examProfileId ? this.published.get(`${examProfileId}|${locale}`) : undefined;
    if (published) return published.manifest;
    const files = this.packs[locale];
    const entry = files.pack.manifests.find((m) => m.exam_profile === examProfileId) ?? files.pack.manifests[0];
    if (!entry) throw new Error(`seed pack ${files.pack.variant_id}/${locale} has no manifest`);
    const load = files.manifests[entry.path];
    if (!load) throw new Error(`seed pack is missing ${entry.path}`);
    return load() as Manifest;
  }

  subjects(locale: ContentLocale, examProfileId?: string | null): SubjectView[] {
    const m = this.manifest(locale, examProfileId);
    const free = new Set(m.free.deep_dive_chapters);
    return [...m.subjects]
      .sort((a, b) => a.sort - b.sort)
      .map((s) => ({
        id: s.id,
        name: s.name,
        colorFamily: s.color_family,
        units: unitNames(s),
        chapters: [...s.chapters]
          .sort((a, b) => a.sort - b.sort)
          .map((c) => ({
            id: c.id,
            name: c.name,
            subjectId: s.id,
            unitId: c.unit,
            free: c.free_deep_dive || free.has(c.id),
            topics: c.topics.map((t) => this.topicView(m, t, c.free_deep_dive, free.has(c.id), locale)).filter((t): t is TopicView => t !== null),
          })),
      }));
  }

  /** Every topic in syllabus order. */
  topics(locale: ContentLocale, examProfileId?: string | null): TopicView[] {
    return this.subjects(locale, examProfileId).flatMap((s) => s.chapters.flatMap((c) => c.topics));
  }

  topic(locale: ContentLocale, topicId: string, examProfileId?: string | null): TopicView | null {
    return this.topics(locale, examProfileId).find((t) => t.id === topicId) ?? null;
  }

  chapterOf(locale: ContentLocale, topicId: string, examProfileId?: string | null): ChapterView | null {
    for (const s of this.subjects(locale, examProfileId)) for (const c of s.chapters) if (c.topics.some((t) => t.id === topicId)) return c;
    return null;
  }

  subjectOf(locale: ContentLocale, topicId: string, examProfileId?: string | null): SubjectView | null {
    return this.subjects(locale, examProfileId).find((s) => s.chapters.some((c) => c.topics.some((t) => t.id === topicId))) ?? null;
  }

  /** Opens a bundle that is on the device, or returns null (the caller shows LRN-16 / LES-11). */
  load(locale: ContentLocale, topicId: string, mode: BundleMode, examProfileId?: string | null): LoadedBundle | null {
    const m = this.manifest(locale, examProfileId);
    const t = m.topics[topicId];
    const entry = t?.bundles[mode];
    if (!t || !entry) return null;
    const got = this.read(locale, entry);
    if (!got) return null;
    return { bundle: got.bundle, hash: got.hash, examDepth: depthMap(t) };
  }

  /** A topic's little learner activities (story, song, play) in path order, from the manifest. */
  activities(locale: ContentLocale, topicId: string, examProfileId?: string | null): ActivityEntry[] {
    return this.manifest(locale, examProfileId).topics[topicId]?.activities ?? [];
  }

  /** The story, song or play bundle that holds a topic's activities, if it is on the device. */
  loadActivities(locale: ContentLocale, topicId: string, kind: 'story' | 'song' | 'play', examProfileId?: string | null): { bundle: ActivityBundle; hash: string } | null {
    const entry = this.manifest(locale, examProfileId).topics[topicId]?.bundles[kind];
    const got = entry ? this.read(locale, entry) : null;
    return got ? { bundle: got.bundle as unknown as ActivityBundle, hash: got.hash } : null;
  }

  /**
   * Image for a media ref's file (`assets/<sha>.webp`): bundled when it is in the seed pack, else
   * from the content server the published manifest names (as the web app resolves it).
   */
  asset(locale: ContentLocale, path: string): ImageSourcePropType | undefined {
    const key = path.replace(/^\//, '');
    const bundled = this.packs[locale].assets[key];
    if (bundled) return bundled;
    if (/^https?:\/\//.test(path)) return { uri: path };
    return this.assetBase ? { uri: this.assetBase + key } : undefined;
  }

  /** `listed`: in the manifest's free list, which carries today's rotating free chapters too. */
  private topicView(m: Manifest, topicId: string, chapterFree: boolean, listed: boolean, locale: ContentLocale): TopicView | null {
    const t = m.topics[topicId];
    if (!t) return null;
    const dd = t.bundles.deep_dive;
    let minutes: number | null = null;
    if (dd) {
      const b = this.read(locale, dd)?.bundle;
      minutes = b?.bites[0]?.estimated_minutes ?? b?.estimated_minutes ?? null;
    }
    return {
      id: topicId,
      name: t.name,
      chapterId: t.chapter,
      sort: t.sort,
      depth: depthMap(t),
      hasDeepDive: Boolean(dd),
      hasQuickRevision: Boolean(t.bundles.quick_revision),
      // A rotating free chapter's Deep Dive is published with is_free false (it is free today only).
      freeDeepDive: listed || (chapterFree && (dd?.is_free ?? true)),
      minutes,
    };
  }
}

/** Read defensively: a later manifest may add `units: [{ id, name }]` to each subject. */
function unitNames(subject: Manifest['subjects'][number]): { id: string; name: string }[] {
  const raw = (subject as { units?: unknown }).units;
  if (!Array.isArray(raw)) return [];
  return raw.filter((u): u is { id: string; name: string } => typeof u === 'object' && u !== null && typeof (u as { id?: unknown }).id === 'string' && typeof (u as { name?: unknown }).name === 'string');
}

function depthMap(t: TopicEntry): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(t.depth)) if (typeof v === 'number') out[k] = v;
  return out;
}
