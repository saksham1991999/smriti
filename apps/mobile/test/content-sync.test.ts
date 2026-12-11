/**
 * TRD §3.2 on the phone: the server's manifest (`GET /v1/content/manifest`) replaces the seed
 * pack's, bundles come from the CDN through app-core's ContentManager (hash checked), and the seed
 * pack serves whenever the server cannot. The fake server below plays the API and the CDN.
 */
import { InMemoryStorage, MemoryKeyValueStore, canonicalJson, sha256Hex, type Fetch, type FileStore, type HttpResponse } from '@smriti/app-core';
import type { Manifest } from '@smriti/content-schema/runtime';

import { createStore } from 'zustand/vanilla';

import { ContentDownloads, currentChapters, needsNewerApp, onExamChange } from '../src/content/downloads';
import { ContentRepo } from '../src/content/repo';
import { seedPacks } from '../src/seed/generated';
import { createMobileApiClient } from '../src/services/api';
import type { SeedPackFiles } from '../src/seed/types';
import { createTestApp, nodeCrypto } from './harness';

const EXAM = 'fx-exam-2027';
const API = 'http://api.test';
const CDN = 'https://cdn.test/c';
const TOPIC_A = 'fx.chapter-a.topic-a';
const TOPIC_C = 'fx.chapter-a.topic-c';
const TOPIC_D = 'fx.chapter-a.topic-d';

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const seedManifest = () => clone(new ContentRepo(seedPacks).manifest('en', EXAM));

function reply(status: number, body: unknown): HttpResponse {
  return { status, ok: status >= 200 && status < 300, json: async () => body, text: async () => JSON.stringify(body), headers: { get: (n) => (n.toLowerCase() === 'content-type' ? 'application/json' : null) } };
}

/** The API's manifest pointer plus the CDN's files, with the faults the tests switch on. */
class FakeServer {
  manifests = new Map<string, Manifest>();
  files = new Map<string, unknown>();
  log: string[] = [];
  rotating: string[] = [];
  apiDown = false;
  wrongManifestHash = false;
  inline = false;
  /** When set, the CDN answers every manifest file with this status. */
  manifestStatus: number | null = null;
  /** Paths the CDN answers with a changed body (a corrupted or tampered file). */
  tampered = new Set<string>();

  constructor() {
    const m = seedManifest();
    m.version = 2; // a later publish of the same bundles
    this.manifests.set('en', m);
    for (const [path, load] of Object.entries(seedPacks.en.bundles)) this.files.set(path, load());
  }

  fetch: Fetch = async (url) => {
    const u = new URL(url);
    this.log.push(u.origin === API ? `API ${u.pathname}?locale=${u.searchParams.get('locale')}` : `CDN ${u.pathname.replace('/c/', '')}`);
    if (u.origin === API) {
      if (this.apiDown) return reply(500, { type: 'about:blank', title: 'Server error', status: 500, code: 'internal' });
      const locale = u.searchParams.get('locale') ?? 'en';
      const m = this.manifests.get(locale);
      if (!m) return reply(404, { type: 'about:blank', title: 'Not found', status: 404, code: 'manifest_not_published' });
      const hash = this.wrongManifestHash ? 'f'.repeat(64) : await sha256Hex(nodeCrypto, canonicalJson(m));
      return reply(200, {
        exam_profile_id: EXAM,
        locale,
        version: m.version,
        hash,
        url: `${CDN}/manifests/${EXAM}.${locale}.json`,
        base_url: CDN,
        bundle_url_template: `${CDN}/bundles/{hash}.json`,
        patch_url_template: `${CDN}/patches/{from_hash}-{to_hash}.json`,
        free_rotating_chapters: this.rotating,
        manifest: this.inline ? m : null,
      });
    }
    const path = u.pathname.replace(/^\/c\//, '');
    const m = /^manifests\/(.+)\.(en|hi)\.json$/.exec(path);
    if (m && this.manifestStatus) return reply(this.manifestStatus, null);
    const body = m ? this.manifests.get(m[2]!) : this.files.get(path);
    if (body === undefined) return reply(404, null);
    return reply(200, this.tampered.has(path) ? { ...(body as object), tampered: true } : body);
  };

  /** Publishes a new version of one bundle and returns its manifest entry. */
  async publish(topicId: string, mode: string, change: (bundle: Record<string, unknown>) => Record<string, unknown>) {
    const m = clone(this.manifests.get('en')!);
    const e = m.topics[topicId]!.bundles[mode]!;
    const json = change(clone(this.files.get(e.path) as Record<string, unknown>));
    const text = canonicalJson(json);
    const hash = await sha256Hex(nodeCrypto, text);
    const next = { ...e, hash, path: e.path.replace(e.hash, hash), size_bytes: text.length, patches: [] };
    this.files.set(next.path, json);
    m.topics[topicId]!.bundles[mode] = next;
    m.version += 1;
    this.manifests.set('en', m);
    return next;
  }

  take(): string[] {
    const out = this.log;
    this.log = [];
    return out;
  }
}

function memoryFiles(): FileStore {
  const m = new Map<string, Uint8Array>();
  return { read: async (p) => m.get(p) ?? null, write: async (p, d) => void m.set(p, d), delete: async (p) => void m.delete(p), exists: async (p) => m.has(p) };
}

/** A seed pack without these topics' bundles: they exist only on the server, like a real chapter. */
function seedWithout(topics: string[]): Record<'en' | 'hi', SeedPackFiles> {
  const drop = (idOrPath: string) => topics.some((t) => idOrPath.includes(`${t}:`) || idOrPath.includes(`${t}.`));
  const en = seedPacks.en;
  const bundles = Object.fromEntries(Object.entries(en.bundles).filter(([path]) => !drop(path.replace('bundles/', ''))));
  return { ...seedPacks, en: { ...en, bundles, pack: { ...en.pack, bundles: en.pack.bundles.filter((b) => !drop(b.id)) } } };
}

/** One phone: storage, files and settings survive a restart (a new repo and downloads on them). */
function phone(server: FakeServer, packs = seedWithout([TOPIC_C, TOPIC_D]), appVersion = '1.0.0') {
  const storage = new InMemoryStorage();
  const files = memoryFiles();
  const kv = new MemoryKeyValueStore();
  let online = true;
  const api = createMobileApiClient({ baseUrl: API, fetch: server.fetch, getAccessToken: async () => null, variant: 'fx', platform: 'ios', deviceId: 'device-1' });
  const start = () => {
    const repo = new ContentRepo(packs);
    const downloads = new ContentDownloads({ repo, storage, files, kv, fetch: server.fetch, crypto: nodeCrypto, clock: () => Date.parse('2026-11-01T05:00:00Z'), contentBaseUrl: '', limitBytes: 500 * 1024 * 1024, isOnline: () => online, appVersion });
    return { repo, downloads };
  };
  return { api, storage, kv, start, setOnline: (v: boolean) => (online = v) };
}

const learned = (...ids: string[]) => new Map(ids.map((id) => [id, { status: 'learned' }]));
const ALL_A = [TOPIC_A, 'fx.chapter-a.topic-b', TOPIC_C, TOPIC_D];

test('first download: the manifest replaces the seed one and the current chapter is cached', async () => {
  const server = new FakeServer();
  const p = phone(server);
  const { repo, downloads } = p.start();
  expect(repo.manifest('en', EXAM).version).toBe(1);
  expect(repo.load('en', TOPIC_C, 'deep_dive', EXAM)).toBeNull();
  expect(downloads.configured()).toBe(false);

  expect(await downloads.refresh(p.api, EXAM, 'en')).toEqual({ en: 'updated', hi: 'unpublished' });
  const m = server.manifests.get('en')!;
  const fetched = [TOPIC_C, TOPIC_D].flatMap((t) => (['deep_dive', 'quick_revision', 'practice'] as const).map((k) => `CDN ${m.topics[t]!.bundles[k]!.path}`));
  // The download sequence: pointer, manifest body, the other locale's pointer, then the current chapter's missing bundles.
  expect(server.take()).toEqual([`API /v1/content/manifest?locale=en`, `CDN manifests/${EXAM}.en.json`, `API /v1/content/manifest?locale=hi`, ...fetched]);
  expect(repo.manifest('en', EXAM).version).toBe(2);
  expect(downloads.configured()).toBe(true);
  expect(repo.load('en', TOPIC_C, 'deep_dive', EXAM)).toMatchObject({ hash: m.topics[TOPIC_C]!.bundles.deep_dive!.hash });
  expect(await p.kv.get(`content.manifest.v1:${EXAM}:en`)).toContain('"version":2');
});

test('no change: only the pointer is fetched', async () => {
  const server = new FakeServer();
  const p = phone(server);
  const { downloads } = p.start();
  await downloads.refresh(p.api, EXAM, 'en');
  server.take();
  expect(await downloads.refresh(p.api, EXAM, 'en')).toEqual({ en: 'unchanged', hi: 'unpublished' });
  expect(server.take()).toEqual([`API /v1/content/manifest?locale=en`, `API /v1/content/manifest?locale=hi`]);
});

test('one chapter changed: the bundle on the device is brought up to date', async () => {
  const server = new FakeServer();
  server.inline = true; // local APIs inline the manifest
  const p = phone(server);
  const { repo, downloads } = p.start();
  await downloads.refresh(p.api, EXAM, 'en');
  server.take();

  const next = await server.publish(TOPIC_C, 'deep_dive', (b) => ({ ...b, estimated_minutes: 99 }));
  expect(await downloads.refresh(p.api, EXAM, 'en')).toEqual({ en: 'updated', hi: 'unpublished' });
  expect(server.take()).toEqual([`API /v1/content/manifest?locale=en`, `CDN ${next.path}`, `API /v1/content/manifest?locale=hi`]);
  const loaded = repo.load('en', TOPIC_C, 'deep_dive', EXAM);
  expect(loaded?.hash).toBe(next.hash);
  expect(loaded?.bundle.estimated_minutes).toBe(99);
  expect(repo.manifest('en', EXAM).version).toBe(3);
});

test('a manifest whose hash does not match is refused; a bad bundle keeps its older version', async () => {
  const server = new FakeServer();
  const p = phone(server);
  const { repo, downloads } = p.start();
  await downloads.refresh(p.api, EXAM, 'en');
  const before = repo.load('en', TOPIC_D, 'deep_dive', EXAM)!;

  // The pointer's hash does not match the manifest body.
  const qr = await server.publish(TOPIC_D, 'quick_revision', (b) => ({ ...b, estimated_minutes: 93 }));
  server.wrongManifestHash = true;
  expect((await downloads.refresh(p.api, EXAM, 'en')).en).toBe('error');
  expect(repo.manifest('en', EXAM).version).toBe(2);

  // The manifest is right but the CDN serves a bundle that does not match its hash: the manifest
  // is used, the bad bundle is refused, and the lesson keeps teaching from the version on the device.
  server.wrongManifestHash = false;
  const bad = await server.publish(TOPIC_D, 'deep_dive', (b) => ({ ...b, estimated_minutes: 97 }));
  server.tampered.add(bad.path);
  expect((await downloads.refresh(p.api, EXAM, 'en')).en).toBe('updated');
  expect(repo.manifest('en', EXAM).version).toBe(4);
  expect(repo.load('en', TOPIC_D, 'quick_revision', EXAM)?.hash).toBe(qr.hash);
  expect(repo.load('en', TOPIC_D, 'deep_dive', EXAM)).toMatchObject({ hash: before.hash });

  // Fixed on the CDN: the next refresh brings it in although the manifest did not change.
  server.tampered.clear();
  expect((await downloads.refresh(p.api, EXAM, 'en')).en).toBe('unchanged');
  expect(repo.load('en', TOPIC_D, 'deep_dive', EXAM)?.hash).toBe(bad.hash);
});

test('a refresh that fails half way strands nothing, and the missing bundle never blocks updates', async () => {
  const server = new FakeServer();
  const p = phone(server);
  const first = p.start();
  await first.downloads.refresh(p.api, EXAM, 'en');
  const dId = server.manifests.get('en')!.topics[TOPIC_D]!.bundles.deep_dive!.id;
  await first.downloads.manager.pin(dId); // a Pro download
  const dBefore = first.repo.load('en', TOPIC_D, 'deep_dive', EXAM)!.hash;
  // New versions of C and D; D's file is not on the CDN yet.
  const c = await server.publish(TOPIC_C, 'deep_dive', (b) => ({ ...b, estimated_minutes: 91 }));
  const d = await server.publish(TOPIC_D, 'deep_dive', (b) => ({ ...b, estimated_minutes: 92 }));
  const dBody = server.files.get(d.path);
  server.files.delete(d.path);
  expect((await first.downloads.refresh(p.api, EXAM, 'en')).en).toBe('updated');
  expect(first.repo.manifest('en', EXAM).version).toBe(4);

  // Next start, offline: both lessons open, C at its new version, D at the one on the device.
  p.setOnline(false);
  const again = p.start();
  await again.downloads.hydrate(['en', 'hi'], EXAM);
  expect(again.repo.load('en', TOPIC_C, 'deep_dive', EXAM)?.hash).toBe(c.hash);
  expect(again.repo.load('en', TOPIC_D, 'deep_dive', EXAM)?.hash).toBe(dBefore);
  expect((await p.storage.bundles.get(dId))?.pinned).toBe(true);

  // A later publish still lands while D is missing, and D arrives once the CDN has it.
  p.setOnline(true);
  await server.publish(TOPIC_C, 'quick_revision', (b) => ({ ...b, estimated_minutes: 95 }));
  expect((await again.downloads.refresh(p.api, EXAM, 'en')).en).toBe('updated');
  expect(again.repo.manifest('en', EXAM).version).toBe(5);
  server.files.set(d.path, dBody);
  await again.downloads.refresh(p.api, EXAM, 'en');
  expect(again.repo.load('en', TOPIC_D, 'deep_dive', EXAM)?.hash).toBe(d.hash);
  expect((await p.storage.bundles.get(dId))?.pinned).toBe(true);
});

test('content that needs a newer app is left alone', async () => {
  expect(needsNewerApp('1.2.0', '1.10.0')).toBe(false);
  expect(needsNewerApp('1.10.0', '1.2.0')).toBe(true);
  expect(needsNewerApp('1.0.0', '1.0.0')).toBe(false);
  expect(needsNewerApp('2.0', '1.9.9')).toBe(true);

  // A manifest for a newer app keeps the one in use.
  const server = new FakeServer();
  const p = phone(server);
  const { repo, downloads } = p.start();
  await downloads.refresh(p.api, EXAM, 'en', learned(...ALL_A));
  const m = clone(server.manifests.get('en')!);
  m.min_app_version = '99.0.0';
  m.version = 3;
  server.manifests.set('en', m);
  expect((await downloads.refresh(p.api, EXAM, 'en', learned(...ALL_A))).en).toBe('needs_app_update');
  expect(repo.manifest('en', EXAM).version).toBe(2);

  // A bundle for a newer app is not fetched (prefetch, on demand, LRN-15) and is not offered.
  m.min_app_version = '1.0.0';
  server.manifests.set('en', m);
  await server.publish(TOPIC_C, 'deep_dive', (b) => ({ ...b, estimated_minutes: 98 }));
  server.manifests.get('en')!.topics[TOPIC_C]!.bundles.deep_dive!.min_app_version = '99.0.0';
  server.take();
  expect((await downloads.refresh(p.api, EXAM, 'en', learned(...ALL_A))).en).toBe('updated');
  expect(repo.available('en', TOPIC_C, 'deep_dive', EXAM)).toBe(false);
  await downloads.idle();
  const chapter = repo.subjects('en', EXAM)[0]!.chapters[0]!;
  const plan = await downloads.plan({ id: chapter.id, kind: 'chapter', chapters: [chapter] }, ['en'], EXAM);
  expect(plan.items.map((i) => i.id)).not.toContain(server.manifests.get('en')!.topics[TOPIC_C]!.bundles.deep_dive!.id);
  await downloads.refresh(p.api, EXAM, 'en');
  expect(server.take().filter((l) => l.includes('topic-c.deep_dive'))).toEqual([]);
});

test('an on-demand fetch queued before a refresh never replaces the newer download', async () => {
  const server = new FakeServer();
  const p = phone(server);
  const { repo, downloads } = p.start();
  await downloads.refresh(p.api, EXAM, 'en', learned(...ALL_A));
  const old = server.manifests.get('en')!.topics[TOPIC_C]!.bundles.deep_dive!;
  const next = await server.publish(TOPIC_C, 'deep_dive', (b) => ({ ...b, estimated_minutes: 96 }));
  // The refresh (which caches chapter A at the new version) is queued first, then the chapter
  // screen asks for C with the manifest it still sees.
  const refreshed = downloads.refresh(p.api, EXAM, 'en');
  expect(repo.available('en', TOPIC_C, 'deep_dive', EXAM)).toBe(false);
  await refreshed;
  await downloads.idle();
  expect((await p.storage.bundles.get(old.id))?.hash).toBe(next.hash);
  expect(repo.load('en', TOPIC_C, 'deep_dive', EXAM)?.hash).toBe(next.hash);
  expect(server.take()).not.toContain(`CDN ${old.path}`);
});

test('an exam switch (onboarding or a synced profile) asks for that exam’s content once', () => {
  const ui = createStore(() => ({ goal: 'a', other: 0 }));
  const profile = createStore(() => ({ exam: null as string | null }));
  const seen: (string | null)[] = [];
  const read = () => ui.getState().goal || profile.getState().exam;
  const off = onExamChange(read, [ui, profile], (exam) => seen.push(exam));
  ui.setState({ other: 1 });
  ui.setState({ goal: 'b' });
  ui.setState({ goal: '' });
  profile.setState({ exam: 'c' });
  off();
  ui.setState({ goal: 'd' });
  expect(seen).toEqual(['b', null, 'c']);
});

test('sign-out keeps the content cache rows (their files stay) but ends the pins', async () => {
  const { app } = createTestApp();
  await app.boot();
  const row = { bundle_id: 'fx.chapter-a.topic-c:deep_dive:en', hash: 'a'.repeat(64), path: `bundles/x.${'a'.repeat(64)}.json`, bytes: 10, pinned: true, last_opened_at: '2026-11-01T00:00:00.000Z', source: 'download' as const };
  await app.deps.stores.storage.bundles.put(row);
  await app.signOut();
  expect(await app.deps.stores.storage.bundles.get(row.bundle_id)).toMatchObject({ path: row.path, pinned: false });
  app.stop();
});

test('offline: the seed pack serves, then the kept manifest and bundles after a restart', async () => {
  const server = new FakeServer();
  const p = phone(server);
  p.setOnline(false);
  const first = p.start();
  expect(await first.downloads.refresh(p.api, EXAM, 'en')).toEqual({ en: 'offline', hi: 'offline' });
  expect(server.take()).toEqual([]);
  expect(first.repo.manifest('en', EXAM).version).toBe(1);
  expect(first.repo.load('en', TOPIC_A, 'deep_dive', EXAM)).not.toBeNull();

  p.setOnline(true);
  await first.downloads.refresh(p.api, EXAM, 'en');
  p.setOnline(false);
  server.take();
  const again = p.start();
  expect(again.repo.manifest('en', EXAM).version).toBe(1);
  expect(await again.downloads.hydrate(['en', 'hi'], EXAM)).toBe(6);
  expect(again.repo.manifest('en', EXAM).version).toBe(2);
  expect(again.repo.load('en', TOPIC_C, 'practice', EXAM)).not.toBeNull();
  expect(server.take()).toEqual([]);
});

test('server errors keep the seed pack (or the last manifest) in use', async () => {
  const server = new FakeServer();
  server.apiDown = true;
  const p = phone(server);
  const { repo, downloads } = p.start();
  expect(await downloads.refresh(p.api, EXAM, 'en')).toEqual({ en: 'error', hi: 'error' });
  expect(server.take().every((l) => l.startsWith('API '))).toBe(true);
  expect(repo.manifest('en', EXAM).version).toBe(1);
  expect(repo.load('en', TOPIC_A, 'deep_dive', EXAM)).not.toBeNull();

  // The pointer works but the manifest file is missing on the CDN.
  server.apiDown = false;
  server.manifestStatus = 503;
  expect(await downloads.refresh(p.api, EXAM, 'en')).toEqual({ en: 'error', hi: 'unpublished' });
  expect(repo.manifest('en', EXAM).version).toBe(1);
});

test('a chapter on screen fetches its missing lessons on demand', async () => {
  const server = new FakeServer();
  const p = phone(server);
  const { repo, downloads } = p.start();
  // Everything in chapter A is learned, so nothing is current and nothing is prefetched.
  await downloads.refresh(p.api, EXAM, 'en', learned(...ALL_A));
  expect(server.take().filter((l) => l.startsWith('CDN bundles/'))).toEqual([]);

  expect(repo.available('en', TOPIC_C, 'deep_dive', EXAM)).toBe(false);
  expect(repo.available('en', TOPIC_C, 'deep_dive', EXAM)).toBe(false); // asked twice, fetched once
  await downloads.idle();
  expect(server.take()).toEqual([`CDN ${server.manifests.get('en')!.topics[TOPIC_C]!.bundles.deep_dive!.path}`]);
  expect(repo.available('en', TOPIC_C, 'deep_dive', EXAM)).toBe(true);
  expect(repo.load('en', TOPIC_C, 'deep_dive', EXAM)).not.toBeNull();
});

test('a seed lesson with a newer published version opens from the seed until the new one arrives', async () => {
  const server = new FakeServer();
  const p = phone(server, seedPacks);
  const { repo, downloads } = p.start();
  const seedHash = repo.load('en', TOPIC_A, 'deep_dive', EXAM)!.hash;
  const next = await server.publish(TOPIC_A, 'deep_dive', (b) => ({ ...b, estimated_minutes: 94 }));
  const body = server.files.get(next.path);
  server.files.delete(next.path); // the CDN does not have it yet
  await downloads.refresh(p.api, EXAM, 'en');
  expect(repo.load('en', TOPIC_A, 'deep_dive', EXAM)?.hash).toBe(seedHash);

  server.files.set(next.path, body);
  await downloads.refresh(p.api, EXAM, 'en', learned(...ALL_A));
  expect(repo.load('en', TOPIC_A, 'deep_dive', EXAM)?.hash).toBe(next.hash);
});

test('today’s rotating free chapters from the pointer make a chapter free', async () => {
  const server = new FakeServer();
  const m = server.manifests.get('en')!;
  m.free.deep_dive_chapters = [];
  for (const s of m.subjects) for (const c of s.chapters) c.free_deep_dive = false;
  for (const t of Object.values(m.topics)) if (t?.bundles.deep_dive) t.bundles.deep_dive.is_free = false;
  const p = phone(server, seedPacks);
  const { repo, downloads } = p.start();
  await downloads.refresh(p.api, EXAM, 'en');
  expect(repo.subjects('en', EXAM)[0]!.chapters[0]!.free).toBe(false);
  expect(repo.topic('en', TOPIC_A, EXAM)?.freeDeepDive).toBe(false);

  server.rotating = ['fx.chapter-a'];
  expect((await downloads.refresh(p.api, EXAM, 'en')).en).toBe('unchanged');
  expect(repo.subjects('en', EXAM)[0]!.chapters[0]!.free).toBe(true);
  expect(repo.topic('en', TOPIC_A, EXAM)?.freeDeepDive).toBe(true);
});

test('current chapters: the first not fully learned per subject, plus any in progress', () => {
  const subjects = new ContentRepo(seedPacks).subjects('en', EXAM);
  const chapter = subjects[0]!.chapters[0]!;
  expect(currentChapters(subjects, new Map()).map((c) => c.id)).toEqual([chapter.id]);
  expect(currentChapters(subjects, learned(...ALL_A))).toEqual([]);
  expect(currentChapters(subjects, new Map([...learned(...ALL_A), [TOPIC_C, { status: 'in_progress' }]])).map((c) => c.id)).toEqual([chapter.id]);
});
