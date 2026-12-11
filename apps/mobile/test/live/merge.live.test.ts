import { DevAuthClient, MemoryKeyValueStore, devIdToken } from '@smriti/app-core';
import { waitFor } from '@testing-library/react-native';

import { createTestApp } from '../harness';
import { nodeFetch } from './node-fetch';

const base = process.env.SMRITI_LIVE_API;
const live = base ? test : test.skip;

live('merges guest progress into an existing account through the real API', async () => {
  const identity = { email: `merge-${Date.now()}@example.test`, name: 'Learner' };
  const existing = new DevAuthClient({ baseUrl: base!, fetch: nodeFetch, store: new MemoryKeyValueStore(), clock: () => Date.now() });
  const account = await existing.signInWithIdToken({ provider: 'google', idToken: devIdToken(identity), nonce: 'test' });
  const { app } = createTestApp({ live: { baseUrl: base!, fetch: nodeFetch } });
  try {
    await app.boot();
    await app.ensureSession();
    const guest = (await app.auth.getSession())!;
    await app.record('lesson_completed', { topic_id: 'merge-live-test', mode: 'deep_dive', cards_seen: 4, correct: 3, total: 4, ms_total: 360_000, xp: 20 });
    await app.syncNow();
    expect(await app.deps.stores.storage.outbox.count()).toBe(0);
    expect(await app.continueWithGoogle(identity)).toEqual({ status: 'merge_needed' });
    expect((await app.auth.getSession())?.user.id).toBe(guest.user.id);
    const result = await app.mergeGuestProgress();
    expect(['restored', 'merge_pending']).toContain(result.status);
    await waitFor(async () => {
      await app.merge.recover();
      expect((await app.auth.getSession())?.user.id).toBe(account.user.id);
    }, { timeout: 15_000, interval: 250 });
    await app.sync.pullState({ full: true });
    expect(app.store.getState().streak?.current).toBeGreaterThanOrEqual(1);
    const guestResponse = await nodeFetch(`${base}/v1/me`, { method: 'GET', headers: { Authorization: `Bearer ${guest.accessToken}` } });
    expect(guestResponse.status).toBe(401);
  } finally { app.stop(); }
}, 30_000);
