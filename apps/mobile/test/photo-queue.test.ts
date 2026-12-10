import { queuePhoto, queuedPhoto } from '../src/features/photodoubt/queue';
import { createTestApp } from './harness';

test('queuing the same picked photo twice keeps the first copy', async () => {
  const { app } = createTestApp();
  await app.boot();
  let cleanups = 0;
  (app.deps as { photos?: unknown }).photos = { prepare: async (p: { uri: string }) => ({ uri: `${p.uri}.jpg`, cleanup: () => { cleanups++; } }) };
  const copies: string[] = [];
  const copy = (_from: string, name: string) => { copies.push(name); return `docs/${name}`; };
  const pick = { uri: 'file:///picker/1.heic', width: 10, height: 10 } as never;
  const first = await queuePhoto(app, pick, 'k1', copy);
  const again = await queuePhoto(app, pick, 'k2', copy);
  expect(again).toEqual(first);
  expect(copies).toEqual(['k1.jpg']);
  expect((await queuedPhoto(app))?.key).toBe('k1');
  app.stop();
});

test('restoring a queued photo after a restart keeps its copy', async () => {
  const { app } = createTestApp();
  await app.boot();
  (app.deps as { photos?: unknown }).photos = { prepare: async (p: { uri: string }) => ({ uri: `${p.uri}.jpg`, cleanup: () => undefined }) };
  const copy = (_from: string, name: string) => `docs/${name}`;
  const pick = { uri: 'file:///picker/1.heic', width: 10, height: 10 } as never;
  const first = await queuePhoto(app, pick, 'k1', copy);
  // The restore flow hands back the copy it stored, not the picker's file.
  const restored = await queuePhoto(app, first!.photo, 'k1', copy);
  expect(restored).toEqual(first);
  expect((await queuedPhoto(app))?.key).toBe('k1');
  app.stop();
});
