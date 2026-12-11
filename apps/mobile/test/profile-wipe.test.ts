import { createTestApp } from './harness';

test('signing out clears this profile\'s stored keys, but keeps the install id, the clock baseline and content manifests', async () => {
  const { app } = createTestApp();
  try {
    await app.boot();
    await app.ensureSession();
    const kv = app.deps.stores.kv;
    await kv.set('device.id.v1', 'install-1');
    await kv.set('clock.latest-seen.v1', '1800000000000');
    await kv.set('review-history', '{"2026-12-01":3}');
    await kv.set('comeback-plan', '{}');
    await kv.set('content.manifest.v1:fx:en', '{}');
    await app.signOut();
    expect(await kv.get('review-history')).toBeNull();
    expect(await kv.get('comeback-plan')).toBeNull();
    expect(await kv.get('device.id.v1')).toBe('install-1');
    expect(Number(await kv.get('clock.latest-seen.v1'))).toBeGreaterThanOrEqual(1800000000000);
    expect(await kv.get('content.manifest.v1:fx:en')).toBe('{}');
  } finally {
    app.stop();
  }
});
