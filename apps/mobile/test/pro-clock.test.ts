import { createTestApp } from './harness';

test('setting the device clock back does not bring an ended Pro back', async () => {
  const { app, clock, network } = createTestApp();
  await app.boot();
  network.set(false);
  const ends = clock.now + 60_000;
  app.store.getState().patch('entitlement', { plan: 'pro', status: 'active', pro_until: new Date(ends).toISOString() } as never);
  expect(app.isPro()).toBe(true);
  clock.advance(5 * 86_400_000); // past pro_until and the offline grace days
  expect(app.isPro()).toBe(false);
  clock.now = ends - 1_000; // the student sets the clock back
  expect(app.isPro()).toBe(false);
  expect(Number(await app.deps.stores.kv.get('clock.latest-seen.v1'))).toBeGreaterThan(0);
  app.stop();
});

test('a clock that ran ahead once does not lock out Pro after it is corrected online', async () => {
  const { app, clock } = createTestApp();
  const real = clock.now;
  clock.now = real + 365 * 86_400_000; // booted once with the clock a year ahead
  await app.boot();
  clock.now = real;
  app.store.getState().patch('entitlement', { plan: 'pro', status: 'active', pro_until: new Date(real + 30 * 86_400_000).toISOString() } as never);
  expect(app.isPro()).toBe(true);
  expect(Number(await app.deps.stores.kv.get('clock.latest-seen.v1'))).toBe(real);
  app.stop();
});
