/**
 * Read-aloud on the phone shares the one audio player: the button stops what it started when its
 * screen loses focus or the button goes away.
 */
import { UIProvider } from '@smriti/ui-native';
import { router, Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';

import { FakeApiServer } from '../src/dev/fake-api/server';
import { ReadAloudButton } from '../src/features/speech/ReadAloudButton';
import { provideSpeech } from '../src/features/speech/speech';
import { noAudioIn } from '../src/platform/audio';
import { AppProvider } from '../src/services/context';
import { createTestApp, type TestRig } from './harness';

let rig: TestRig;
const out = { available: true, play: jest.fn(async () => undefined), stop: jest.fn() };

beforeEach(async () => {
  rig = createTestApp({ variant: 'jee' });
  await rig.app.boot();
  await rig.app.ensureSession();
  out.play.mockClear();
  out.stop.mockClear();
  provideSpeech(rig.app, { out, in: noAudioIn });
  const handle = rig.fake.handle.bind(rig.fake);
  jest.spyOn(rig.fake, 'handle').mockImplementation(async (url, init) => {
    if (new URL(url).pathname !== '/v1/speech/read-aloud') return handle(url, init);
    const body = { url: 'https://cdn.test/hello.mp3', quota: { unlimited: true, limit: null, used: 0, remaining: null, resets_at: null } };
    return { status: 200, ok: true, json: async () => body, text: async () => JSON.stringify(body), headers: { get: () => 'application/json' } };
  });
});
afterEach(() => rig.app.stop());

const routes = () => ({
  _layout: () => (
    <AppProvider app={rig.app}>
      <UIProvider mode="light">
        <Stack />
      </UIProvider>
    </AppProvider>
  ),
  index: () => <ReadAloudButton text="Hello" testID="ra" />,
  other: () => null,
});

test('read-aloud stops when its screen loses focus', async () => {
  await renderRouter(routes(), { initialUrl: '/' });
  await fireEvent.press(await screen.findByTestId('ra'));
  await waitFor(() => expect(out.play).toHaveBeenCalledWith('https://cdn.test/hello.mp3'));
  expect(out.stop).not.toHaveBeenCalled();
  await act(async () => router.push('/other'));
  expect(out.stop).toHaveBeenCalled();
});

test('read-aloud stops when the button goes away, and a button that never played stops nothing', async () => {
  await renderRouter(routes(), { initialUrl: '/' });
  await fireEvent.press(await screen.findByTestId('ra'));
  await waitFor(() => expect(out.play).toHaveBeenCalled());
  await screen.unmount();
  expect(out.stop).toHaveBeenCalledTimes(1);

  out.stop.mockClear();
  await renderRouter(routes(), { initialUrl: '/' });
  await screen.findByTestId('ra');
  await screen.unmount();
  expect(out.stop).not.toHaveBeenCalled();
});

test('a failed read that ends after the screen loses focus still says why', async () => {
  const handle = FakeApiServer.prototype.handle;
  let finish!: () => void;
  const held = new Promise<void>((resolve) => { finish = resolve; });
  jest.spyOn(rig.fake, 'handle').mockImplementation(async (url, init) => {
    if (new URL(url).pathname !== '/v1/speech/read-aloud') return handle.call(rig.fake, url, init);
    await held;
    const body = { code: 'limit' };
    return { status: 429, ok: false, json: async () => body, text: async () => JSON.stringify(body), headers: { get: () => 'application/json' } };
  });
  await renderRouter(routes(), { initialUrl: '/' });
  await fireEvent.press(await screen.findByTestId('ra'));
  await act(async () => router.push('/other'));
  await act(async () => finish());
  await act(async () => router.back());
  expect(await screen.findByTestId('ra-note')).toHaveTextContent("That's enough listening for today.");
  expect(out.play).not.toHaveBeenCalled();
});

test('a clip that starts after the button has gone away is stopped', async () => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  let requested = false;
  const handle = FakeApiServer.prototype.handle;
  jest.spyOn(rig.fake, 'handle').mockImplementation(async (url, init) => {
    if (new URL(url).pathname !== '/v1/speech/read-aloud') return handle.call(rig.fake, url, init);
    requested = true;
    await held;
    const body = { url: 'https://cdn.test/late.mp3', quota: { unlimited: true, limit: null, used: 0, remaining: null, resets_at: null } };
    return { status: 200, ok: true, json: async () => body, text: async () => JSON.stringify(body), headers: { get: () => 'application/json' } };
  });
  await renderRouter(routes(), { initialUrl: '/' });
  await fireEvent.press(await screen.findByTestId('ra'));
  await waitFor(() => expect(requested).toBe(true));
  await screen.unmount();
  release();
  await waitFor(() => expect(out.stop).toHaveBeenCalledTimes(1));
  expect(out.play).toHaveBeenCalledWith('https://cdn.test/late.mp3');
});
