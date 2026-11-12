/**
 * The published manifest and bundles reach the phone from a real local apps/api (local mode serves
 * the publish output at /v1/content/files, the way the CDN serves R2). Skipped unless
 * SMRITI_LIVE_API is set; SMRITI_LIVE_CONTENT_EXAM picks the exam profile (default jee-main-2027).
 */
import { InMemoryStorage, MemoryKeyValueStore, type FileStore } from '@smriti/app-core';

import { ContentDownloads } from '../../src/content/downloads';
import { ContentRepo } from '../../src/content/repo';
import { seedPacks } from '../../src/seed/generated';
import { createMobileApiClient } from '../../src/services/api';
import { nodeCrypto } from '../harness';
import { nodeFetch } from './node-fetch';

const BASE = process.env.SMRITI_LIVE_API;
const live = BASE ? describe : describe.skip;
const EXAM = process.env.SMRITI_LIVE_CONTENT_EXAM ?? 'jee-main-2027';

live('content manifest from the real API', () => {
  it('replaces the seed manifest and caches the current chapters, hash checked', async () => {
    const m = new Map<string, Uint8Array>();
    const files: FileStore = { read: async (p) => m.get(p) ?? null, write: async (p, d) => void m.set(p, d), delete: async (p) => void m.delete(p), exists: async (p) => m.has(p) };
    const repo = new ContentRepo(seedPacks);
    const downloads = new ContentDownloads({ repo, storage: new InMemoryStorage(), files, kv: new MemoryKeyValueStore(), fetch: nodeFetch, crypto: nodeCrypto, clock: () => Date.now(), contentBaseUrl: '', limitBytes: 500 * 1024 * 1024, isOnline: () => true });
    const api = createMobileApiClient({ baseUrl: BASE!, fetch: nodeFetch, getAccessToken: async () => null, variant: 'all', platform: 'ios', deviceId: 'live-device' });

    const out = await downloads.refresh(api, EXAM, 'en');
    expect(out.en).toBe('updated');
    const manifest = repo.manifest('en', EXAM);
    expect(manifest.exam_profile).toBe(EXAM);
    const chapter = repo.subjects('en', EXAM)[0]!.chapters[0]!;
    const topic = chapter.topics.find((t) => t.hasDeepDive)!;
    expect(repo.load('en', topic.id, 'deep_dive', EXAM)?.hash).toBe(manifest.topics[topic.id]!.bundles.deep_dive!.hash);
    expect((await downloads.refresh(api, EXAM, 'en')).en).toBe('unchanged');
    console.log(`live: ${EXAM} en v${manifest.version}, ${repo.subjects('en', EXAM).length} subjects, ${Object.keys(manifest.topics).length} topics; first chapter ${chapter.id} cached (${(await downloads.usage()).bundles} bundles)`);
  });
});
