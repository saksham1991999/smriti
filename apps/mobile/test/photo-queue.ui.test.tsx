/**
 * Photo doubt on PhotoDoubtSession, more states: the offline queue (kept with its key, sent when
 * the network returns or when the screen opens online), unreadable photos, similar questions and
 * the dev fake API. Store reads are polled with `until`, not an async `waitFor` callback: that
 * leaves work running into the next test, whose screen then renders empty.
 */
import { router } from 'expo-router';
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import path from 'node:path';

import { queuedPhoto } from '../src/features/photodoubt/queue';
import { FakePhotoSource } from '../src/platform/photos';
import { provideAppForTests } from '../src/services/device';
import { onboardAdult } from './features.helpers';
import { createTestApp, type TestRig } from './harness';

// The offline queue copies the photo into the documents folder; here the copy is recorded.
const mockFiles = new Set<string>();
/** Each copy as [from, to]. */
const mockCopies: [string, string][] = [];
jest.mock('expo-file-system', () => {
  class File {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = parts.map((p) => (typeof p === 'string' ? p : p.uri)).join('/');
    }
    get exists() {
      return mockFiles.has(this.uri);
    }
    copy(to: File) {
      mockCopies.push([this.uri, to.uri]);
      mockFiles.add(to.uri);
    }
    delete() {
      mockFiles.delete(this.uri);
    }
  }
  class Directory extends File {
    create() {}
  }
  return { File, Directory, Paths: { document: 'file:///docs' } };
});

const appDir = path.join(__dirname, '..', 'app');
let rig: TestRig;
/** Extra fake answers by path (GET bodies), checked before the fake API. */
let routes: Record<string, unknown> = {};

beforeEach(() => {
  routes = {};
  mockCopies.length = 0;
  rig = createTestApp({ variant: 'all' });
  provideAppForTests(rig.app);
});
afterEach(() => {
  rig.app.stop();
  provideAppForTests(null);
});

async function makePro(consent: { age_band: string; state: string; scopes: string[]; needs_consent: boolean } = { age_band: '18p', state: 'not_required', scopes: [], needs_consent: false }) {
  await onboardAdult(rig, { 'feature.photo_doubt': true });
  const user = [...rig.fake.users.values()].find((u) => u.id === rig.app.store.getState().session.userId)!;
  user.entitlement = { plan: 'pro', pro_until: null, status: 'active' };
  await rig.app.syncNow();
  const handle = rig.fake.handle.bind(rig.fake);
  jest.spyOn(rig.fake, 'handle').mockImplementation(async (url, init) => {
    const path = new URL(url).pathname;
    if (path === '/v1/guardian/consent' || routes[path]) {
      const body = routes[path] ?? consent;
      return { status: 200, ok: true, json: async () => body, text: async () => JSON.stringify(body), headers: { get: () => 'application/json' } };
    }
    return handle(url, init);
  });
}

/** Polls a store read outside act(), so no async act overlaps the next screen's updates. */
async function until(check: () => Promise<boolean>, ms = 5_000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error('condition not met');
    await new Promise((r) => setTimeout(r, 25));
  }
}

const readOk = async () => new Response(JSON.stringify({ id: 'photo-1', status: 'read', question_text: 'Question' }), { status: 201, headers: { 'Content-Type': 'application/json' } });
const solved = async () => new Response('event: session\ndata: {"session_id":"s1","resumed":false}\n\nevent: delta\ndata: {"text":"Hint"}\n\nevent: done\ndata: {"status":"ok"}\n\n', { status: 200, headers: { 'Content-Type': 'text/event-stream' } });

test('a photo queued before the app closed is sent when the screen opens online', async () => {
  await makePro();
  rig.app.deps.photos = new FakePhotoSource();
  const photo = { uri: 'file:///docs/photo-doubt-queue/k1.jpg', width: 1200, height: 900, mimeType: 'image/jpeg' };
  mockFiles.add(photo.uri);
  await rig.app.deps.stores.kv.set('photo-doubt.queue.v1', JSON.stringify({ photo, exam: null, key: 'k1', userId: rig.app.store.getState().session.userId, createdAt: '2026-10-30T04:00:00.000Z' }));
  const keys: string[] = [];
  rig.app.deps.photoUploadFetch = async (_url, init) => {
    keys.push((init.headers as Record<string, string>)['Idempotency-Key']!);
    return readOk();
  };
  await renderRouter(appDir, { initialUrl: '/photo-doubt' });
  await screen.findByText('Question');
  expect(keys).toEqual(['k1']);
});

test('an unreadable photo shows the reason with [Retake]', async () => {
  await makePro();
  rig.app.deps.photos = new FakePhotoSource();
  rig.app.deps.photoUploadFetch = async () => new Response(JSON.stringify({ id: 'photo-1', status: 'unreadable', reason: 'blurry' }), { status: 201, headers: { 'Content-Type': 'application/json' } });
  await renderRouter(appDir, { initialUrl: '/photo-doubt' });
  await fireEvent.press(await screen.findByTestId('photo-camera'));
  await fireEvent.press(await screen.findByTestId('photo-use'));
  expect(await screen.findByTestId('photo-unavailable')).toHaveTextContent('This photo is a bit blurry.');
  expect(screen.queryByTestId('photo-solve')).toBeNull();
  await fireEvent.press(screen.getByTestId('photo-retake'));
  await screen.findByTestId('photo-use');
});

test('after the hint, similar questions open practice with the fixed set', async () => {
  await makePro();
  rig.app.deps.photos = new FakePhotoSource();
  rig.app.deps.photoUploadFetch = readOk;
  rig.app.deps.streamFetch = solved;
  routes['/v1/ai/doubt-photos/photo-1/similar'] = { photo_id: 'photo-1', concepts: [{ id: 'c1', name: { en: 'Linear equations', hi: 'रैखिक समीकरण' }, topic_id: 't1' }], question_ids: ['q1', 'q2'] };
  // The drill screen is not under test: record the push instead of opening it.
  const push = jest.spyOn(router, 'push').mockImplementation(() => undefined);
  await renderRouter(appDir, { initialUrl: '/photo-doubt' });
  await fireEvent.press(await screen.findByTestId('photo-camera'));
  await fireEvent.press(await screen.findByTestId('photo-use'));
  await fireEvent.press(await screen.findByTestId('photo-solve'));
  expect(await screen.findByTestId('photo-concepts')).toHaveTextContent('Concepts used: Linear equations');
  await fireEvent.press(await screen.findByTestId('photo-similar'));
  expect(push).toHaveBeenCalledWith({ pathname: '/drill', params: { questions: 'q1,q2', source: 'photo_doubt' } });
  push.mockRestore();
});

test('offline, the photo is kept with its key and sent when the network returns', async () => {
  await makePro();
  rig.app.deps.photos = new FakePhotoSource();
  const keys: string[] = [];
  rig.app.deps.photoUploadFetch = async (_url, init) => {
    keys.push((init.headers as Record<string, string>)['Idempotency-Key']!);
    return readOk();
  };
  rig.network.set(false);
  await renderRouter(appDir, { initialUrl: '/photo-doubt' });
  await fireEvent.press(await screen.findByTestId('photo-camera'));
  await fireEvent.press(await screen.findByTestId('photo-use'));
  expect(await screen.findByTestId('photo-offline')).toHaveTextContent(/We'll solve it when you're back online\./);
  await until(async () => (await queuedPhoto(rig.app)) !== null);
  const q = (await queuedPhoto(rig.app))!;
  expect(q.photo.uri).toMatch(/^file:\/\/\/docs\/photo-doubt-queue\/.+\.jpg$/);
  expect(mockFiles.has(q.photo.uri)).toBe(true);
  // The re-encoded JPEG (no EXIF) is kept, never the picker's original file.
  expect(mockCopies).toEqual([['file:///fake/prepared.jpg', q.photo.uri]]);
  expect(q.userId).toBe(rig.app.store.getState().session.userId);
  expect(keys).toHaveLength(0);

  rig.network.set(true);
  await screen.findByText('Question');
  expect(keys).toEqual([q.key]);
  await until(async () => (await queuedPhoto(rig.app)) === null);
  expect(mockFiles.has(q.photo.uri)).toBe(false);
});

test('in fake mode the dev fake API reads the photo, streams a hint, then the full solution', async () => {
  await makePro();
  rig.app.deps.photos = new FakePhotoSource();
  // As src/services/device.ts wires it in fake mode: the upload reaches the fake without the photo.
  rig.app.deps.photoUploadFetch = (url, init) => rig.fake.handle(url, { method: 'POST', headers: init.headers as Record<string, string> }) as unknown as Promise<Response>;
  await renderRouter(appDir, { initialUrl: '/photo-doubt' });
  await fireEvent.press(await screen.findByTestId('photo-camera'));
  await fireEvent.press(await screen.findByTestId('photo-use'));
  await screen.findByText('[fake] The question in your photo');
  await fireEvent.press(screen.getByTestId('photo-solve'));
  await waitFor(() => expect(screen.getByTestId('photo-answer')).toHaveTextContent(/A hint to start with/));
  expect(screen.queryByTestId('photo-similar')).toBeNull();
  await fireEvent.press(await screen.findByTestId('photo-reveal'));
  await waitFor(() => expect(screen.getByTestId('photo-answer')).toHaveTextContent(/The full solution/));
  expect(screen.queryByTestId('photo-reveal')).toBeNull();
});

test("another learner's queued photo is deleted, never uploaded", async () => {
  await makePro();
  rig.app.deps.photos = new FakePhotoSource();
  const photo = { uri: 'file:///docs/photo-doubt-queue/a1.jpg', width: 1200, height: 900, mimeType: 'image/jpeg' };
  mockFiles.add(photo.uri);
  await rig.app.deps.stores.kv.set('photo-doubt.queue.v1', JSON.stringify({ photo, exam: null, key: 'a1', userId: 'someone-else', createdAt: '2026-10-30T04:00:00.000Z' }));
  const upload = jest.fn(readOk);
  rig.app.deps.photoUploadFetch = upload;
  await renderRouter(appDir, { initialUrl: '/photo-doubt' });
  await screen.findByTestId('photo-camera');
  await until(async () => (await queuedPhoto(rig.app)) === null);
  expect(mockFiles.has(photo.uri)).toBe(false);
  expect(upload).not.toHaveBeenCalled();
});

test('sign-out deletes the queued photo, its file and the role-play revisit marks', async () => {
  await makePro();
  const photo = { uri: 'file:///docs/photo-doubt-queue/s1.jpg', width: 1200, height: 900, mimeType: 'image/jpeg' };
  mockFiles.add(photo.uri);
  await rig.app.deps.stores.kv.set('photo-doubt.queue.v1', JSON.stringify({ photo, exam: null, key: 's1', userId: 'u', createdAt: '2026-10-30T04:00:00.000Z' }));
  await rig.app.deps.stores.kv.set('lesson.revisit.v1', JSON.stringify(['card-1']));
  await rig.app.signOut();
  expect(await rig.app.deps.stores.kv.get('photo-doubt.queue.v1')).toBeNull();
  expect(await rig.app.deps.stores.kv.get('lesson.revisit.v1')).toBeNull();
  expect(mockFiles.has(photo.uri)).toBe(false);
});

test('leaving the screen aborts a running solve stream', async () => {
  await makePro();
  rig.app.deps.photos = new FakePhotoSource();
  rig.app.deps.photoUploadFetch = readOk;
  let signal: AbortSignal | null = null;
  rig.app.deps.streamFetch = async (req) => {
    signal = req.signal;
    // A stream that sends the session and then never ends.
    const body = new ReadableStream<Uint8Array>({ start: (c) => c.enqueue(new TextEncoder().encode('event: session\ndata: {"session_id":"s1","resumed":false}\n\n')) });
    return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  };
  await renderRouter(appDir, { initialUrl: '/photo-doubt' });
  await fireEvent.press(await screen.findByTestId('photo-camera'));
  await fireEvent.press(await screen.findByTestId('photo-use'));
  await fireEvent.press(await screen.findByTestId('photo-solve'));
  await until(async () => signal !== null);
  expect(signal!.aborted).toBe(false);
  await screen.unmount();
  expect(signal!.aborted).toBe(true);
});

test('the fake API applies the contract gate: Pro, age and the uploads consent', async () => {
  await makePro();
  const token = await rig.app.auth.getAccessToken();
  const user = [...rig.fake.users.values()].find((u) => u.id === rig.app.store.getState().session.userId)!;
  const upload = async () => {
    const res = await rig.fake.handle('http://fake.local/v1/ai/doubt-photos', { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
    return { status: res.status, code: ((await res.json()) as { code?: string }).code };
  };
  const consent = jest.spyOn(rig.fake.features.guardian, 'myConsent');
  consent.mockReturnValue({ state: 'not_required', age_band: '18p', scopes: [] } as never);
  expect((await upload()).status).toBe(201);
  consent.mockReturnValue({ state: 'granted', age_band: '13_17', scopes: ['account'] } as never);
  expect(await upload()).toEqual({ status: 403, code: 'guardian_consent_required' });
  consent.mockReturnValue({ state: 'granted', age_band: '13_17', scopes: ['account', 'uploads'] } as never);
  expect((await upload()).status).toBe(201);
  consent.mockReturnValue({ state: 'required', age_band: '10_12', scopes: [] } as never);
  expect(await upload()).toEqual({ status: 403, code: 'photo_doubt_not_for_age' });
  consent.mockReturnValue({ state: 'not_required', age_band: '18p', scopes: [] } as never);
  user.entitlement = { plan: 'free', pro_until: null, status: 'active' } as typeof user.entitlement;
  expect(await upload()).toEqual({ status: 403, code: 'pro_required' });
});
