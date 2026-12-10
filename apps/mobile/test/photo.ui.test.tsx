import { ApiError } from '@smriti/api-client';
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import path from 'node:path';

import { FakePhotoSource } from '../src/platform/photos';
import { provideAppForTests } from '../src/services/device';
import { readPhotoDoubt } from '../src/services/tutor';
import { onboardAdult } from './features.helpers';
import { createTestApp, type TestRig } from './harness';

const appDir = path.join(__dirname, '..', 'app');
let rig: TestRig;
/** Extra fake answers by path (GET bodies), checked before the fake API. */
let routes: Record<string, unknown> = {};

beforeEach(() => {
  routes = {};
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

test('the enabled photo feature is reachable from practice', async () => {
  await makePro();
  await renderRouter(appDir, { initialUrl: '/practice' });
  await fireEvent.press(await screen.findByTestId('prc-snap'));
  await screen.findByTestId('photo-camera');
});

test('reads an edited photo question and streams a hint and full solution', async () => {
  await makePro();
  const source = new FakePhotoSource();
  rig.app.deps.photos = source;
  const cleanup = jest.fn();
  jest.spyOn(source, 'prepare').mockResolvedValue({ body: new Blob(['image']), uri: 'file:///fake/prepared.jpg', cleanup });
  const uploads: RequestInit[] = [];
  rig.app.deps.photoUploadFetch = async (_url, init) => {
    uploads.push(init);
    return new Response(JSON.stringify({ id: 'photo-1', status: 'read', question_text: 'Original question' }), { status: 201, headers: { 'Content-Type': 'application/json' } });
  };
  const requests: { question_text?: string; reveal: boolean }[] = [];
  rig.app.deps.streamFetch = async (req) => {
    expect(req.url).toContain('/v1/ai/doubt-photos/photo-1/solve');
    requests.push(await req.json() as { question_text?: string; reveal: boolean });
    return new Response(`event: session\ndata: {"session_id":"s1","resumed":${requests.length > 1}}\n\nevent: delta\ndata: {"text":"${requests.length === 1 ? 'A hint' : 'Full answer'}"}\n\nevent: done\ndata: {"status":"ok"}\n\n`, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  };
  await renderRouter(appDir, { initialUrl: '/photo-doubt' });
  await fireEvent.press(await screen.findByTestId('photo-camera'));
  await fireEvent.press(await screen.findByTestId('photo-use'));
  await screen.findByText('Original question');
  expect(cleanup).toHaveBeenCalledTimes(1);
  expect(uploads[0]?.headers).toMatchObject({ 'Content-Type': 'image/jpeg', 'Idempotency-Key': expect.any(String), Authorization: expect.stringMatching(/^Bearer /) });
  await fireEvent.press(screen.getByTestId('photo-edit'));
  await fireEvent.changeText(screen.getByTestId('photo-question-input'), 'Corrected question');
  await fireEvent.press(screen.getByTestId('photo-solve'));
  await waitFor(() => expect(screen.getByTestId('photo-answer')).toHaveTextContent(/A hint/));
  await fireEvent.press(await screen.findByTestId('photo-reveal'));
  await waitFor(() => expect(screen.getByTestId('photo-answer')).toHaveTextContent(/Full answer/));
  expect(requests).toEqual([
    expect.objectContaining({ question_text: 'Corrected question', reveal: false }),
    expect.objectContaining({ question_text: 'Corrected question', reveal: true }),
  ]);
  expect(screen.getByTestId('photo-follow-up')).toBeTruthy();
});

test('denied uploads do not send a solution and prepared data is cleaned up', async () => {
  await makePro();
  const source = new FakePhotoSource();
  const cleanup = jest.fn();
  jest.spyOn(source, 'prepare').mockResolvedValue({ body: new Blob(['image']), uri: 'file:///fake/prepared.jpg', cleanup });
  rig.app.deps.photos = source;
  rig.app.deps.photoUploadFetch = async () => new Response(JSON.stringify({ status: 403, code: 'guardian_consent_required', title: 'Consent required' }), { status: 403, headers: { 'Content-Type': 'application/problem+json' } });
  await renderRouter(appDir, { initialUrl: '/photo-doubt' });
  await fireEvent.press(await screen.findByTestId('photo-camera'));
  await fireEvent.press(await screen.findByTestId('photo-use'));
  expect(await screen.findByTestId('photo-upload-error')).toHaveTextContent(/parent or guardian/);
  expect(screen.queryByTestId('photo-solve')).toBeNull();
  expect(cleanup).toHaveBeenCalledTimes(1);
});

test('a minor without upload consent is sent to AUTH-18 before any photo is taken', async () => {
  await makePro({ age_band: '13_17', state: 'granted', scopes: ['account'], needs_consent: false });
  const source = new FakePhotoSource();
  const take = jest.spyOn(source, 'takePhoto');
  rig.app.deps.photos = source;
  const r = renderRouter(appDir, { initialUrl: '/photo-doubt' });
  await r;
  expect(await screen.findByTestId('photo-upload-error')).toHaveTextContent(/parent or guardian/);
  expect(screen.queryByTestId('photo-camera')).toBeNull();
  await fireEvent.press(screen.getByTestId('photo-ask-grown-up'));
  await waitFor(() => expect(r.getPathname()).toBe('/consent/ask'));
  expect(r.getSearchParams()).toMatchObject({ scope: 'uploads', from: '/photo-doubt' });
  expect(take).not.toHaveBeenCalled();
});

test('a failed upload retries with the same idempotency key', async () => {
  await makePro();
  const source = new FakePhotoSource();
  const cleanup = jest.fn();
  jest.spyOn(source, 'prepare').mockResolvedValue({ body: new Blob(['same image']), uri: 'file:///fake/prepared.jpg', cleanup });
  rig.app.deps.photos = source;
  const keys: string[] = [];
  rig.app.deps.photoUploadFetch = async (_url, init) => {
    keys.push((init.headers as Record<string, string>)['Idempotency-Key']!);
    const ok = keys.length > 1;
    return new Response(JSON.stringify(ok ? { id: 'photo-1', status: 'read', question_text: 'Question' } : { status: 503, code: 'unavailable', title: 'Unavailable' }), { status: ok ? 201 : 503, headers: { 'Content-Type': 'application/json' } });
  };
  await renderRouter(appDir, { initialUrl: '/photo-doubt' });
  await fireEvent.press(await screen.findByTestId('photo-camera'));
  await fireEvent.press(await screen.findByTestId('photo-use'));
  await fireEvent.press(await screen.findByTestId('photo-retry'));
  await screen.findByText('Question');
  expect(keys).toHaveLength(2);
  expect(keys[1]).toBe(keys[0]);
  expect(cleanup).toHaveBeenCalledTimes(2);
});

test('a crisis result keeps the helplines returned by the server', async () => {
  await makePro();
  rig.app.deps.photos = new FakePhotoSource();
  rig.app.deps.photoUploadFetch = async () => new Response(JSON.stringify({ id: 'photo-1', status: 'read', question_text: 'Question' }), { status: 201, headers: { 'Content-Type': 'application/json' } });
  rig.app.deps.streamFetch = async () => new Response('event: session\ndata: {"session_id":"s1","resumed":false}\n\nevent: safety\ndata: {"kind":"crisis","helplines":[{"name":"Test line","number":"123"}]}\n\nevent: done\ndata: {"status":"crisis"}\n\n', { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  await renderRouter(appDir, { initialUrl: '/photo-doubt' });
  await fireEvent.press(await screen.findByTestId('photo-camera'));
  await fireEvent.press(await screen.findByTestId('photo-use'));
  await fireEvent.press(await screen.findByTestId('photo-solve'));
  await screen.findByText('Call Test line');
  expect(screen.queryByTestId('photo-reveal')).toBeNull();
});

test('a failed solution retries the same message without creating a duplicate', async () => {
  await makePro();
  rig.app.deps.photos = new FakePhotoSource();
  rig.app.deps.photoUploadFetch = async () => new Response(JSON.stringify({ id: 'photo-1', status: 'read', question_text: 'Question' }), { status: 201, headers: { 'Content-Type': 'application/json' } });
  const ids: string[] = [];
  rig.app.deps.streamFetch = async (req) => {
    const body = await req.json() as { client_message_id: string };
    ids.push(body.client_message_id);
    if (ids.length === 1) throw new Error('Connection lost');
    return new Response('event: session\ndata: {"session_id":"s1","resumed":true}\n\nevent: delta\ndata: {"text":"Hint"}\n\nevent: done\ndata: {"status":"ok"}\n\n', { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  };
  await renderRouter(appDir, { initialUrl: '/photo-doubt' });
  await fireEvent.press(await screen.findByTestId('photo-camera'));
  await fireEvent.press(await screen.findByTestId('photo-use'));
  await fireEvent.press(await screen.findByTestId('photo-solve'));
  await screen.findByTestId('photo-solve-error');
  await fireEvent.press(screen.getByTestId('photo-retry'));
  await waitFor(() => expect(screen.getByTestId('photo-answer')).toHaveTextContent(/Hint/));
  expect(ids).toHaveLength(2);
  expect(ids[1]).toBe(ids[0]);
});

test('a non-JSON error from the photo upload is an ApiError with its status', async () => {
  await makePro();
  const source = new FakePhotoSource();
  const cleanup = jest.fn();
  jest.spyOn(source, 'prepare').mockResolvedValue({ body: new Blob(['image']), uri: 'file:///fake/prepared.jpg', cleanup });
  rig.app.deps.photos = source;
  rig.app.deps.photoUploadFetch = async () => new Response('Bad gateway', { status: 502, headers: { 'Content-Type': 'text/plain' } });
  const error: unknown = await readPhotoDoubt(rig.app, { uri: 'file:///fake/photo.heic' } as never, 'key-1').catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ApiError);
  expect(error).toMatchObject({ status: 502 });
  expect(cleanup).toHaveBeenCalledTimes(1);
});
