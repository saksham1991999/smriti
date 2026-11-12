/**
 * LES-01 narration (real audio port on expo-audio, mute, background) and LES-01.7 sims in a
 * lesson (renderSim: cached sim, task right and wrong, offline fallback, orientation unlock).
 */
import { simSlot, type SimSlotAction } from '@smriti/lesson-core';
import { PlayerProvider, type SimCardData } from '@smriti/lesson-player-native';
import type { HostEvent, HostSession } from '@smriti/sim-bridge';
import { UIProvider } from '@smriti/ui-native';
import { render } from '@testing-library/react-native';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { lockAsync } from 'expo-screen-orientation';
import path from 'node:path';
import { AppState, type AppStateStatus } from 'react-native';

import { LABS } from '../src/content/labs';
import { renderLessonSim } from '../src/features/lesson/LessonSim';
import { nativeAudioPort } from '../src/platform/audio';
import { AppProvider } from '../src/services/context';
import { provideAppForTests } from '../src/services/device';
import type { SimFiles } from '../src/services/labs';
import { createTestApp, type TestRig } from './harness';

// expo-audio: one fake player that records calls and lets the test fire status updates.
const mockPlayer = {
  calls: [] as string[],
  listener: null as ((s: { didJustFinish: boolean; playing: boolean; currentTime: number }) => void) | null,
  replace(src: { uri: string }) {
    this.calls.push(`replace:${src.uri}`);
  },
  play() {
    this.calls.push('play');
  },
  pause() {
    this.calls.push('pause');
  },
  seekTo: async (s: number) => void mockPlayer.calls.push(`seek:${s}`),
  addListener(_name: string, l: (s: { didJustFinish: boolean; playing: boolean; currentTime: number }) => void) {
    this.listener = l;
    return { remove: () => undefined };
  },
};
jest.mock('expo-audio', () => ({
  createAudioPlayer: jest.fn(() => mockPlayer),
  setAudioModeAsync: jest.fn(async () => undefined),
}));
jest.mock('expo-screen-orientation', () => ({
  lockAsync: jest.fn(async () => undefined),
  OrientationLock: { DEFAULT: 0, PORTRAIT_UP: 3 },
}));
// The sim view is a WebView on phones; here it hands its props to the test.
let mockSim: { onEvent: (e: HostEvent) => void; onHost: (s: HostSession | null) => void } | null = null;
jest.mock('../src/ui/SimView', () => ({
  SimView: (p: typeof mockSim) => {
    mockSim = p;
    return null;
  },
}));

jest.setTimeout(60_000);
const appDir = path.join(__dirname, '..', 'app');
let rig: TestRig;
/** AppState listeners, so a test can send the app to the background. */
let handlers: ((s: AppStateStatus) => void)[] = [];

beforeEach(() => {
  handlers = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_t, h) => {
    handlers.push(h as (s: AppStateStatus) => void);
    return { remove: () => undefined } as ReturnType<typeof AppState.addEventListener>;
  });
  rig = createTestApp({ variant: 'jee' });
  provideAppForTests(rig.app);
  mockPlayer.calls = [];
  mockSim = null;
  (lockAsync as jest.Mock).mockClear();
});
afterEach(() => {
  rig.app.stop();
  provideAppForTests(null);
});

async function onboard(r: TestRig) {
  const { app } = r;
  await app.boot();
  await app.ensureSession();
  await app.chooseLocale('en');
  await app.answerGoal(['jee-main-2027'], null);
  await app.answerBirthYear(2008);
  await app.answerLevel('starting');
  await app.nameBuddy('cat', 'Miko');
  await app.plantSeed();
  await app.setDailyGoal(10, true);
  await app.answerReminder(null);
}

// ── Audio port ────────────────────────────────────────────────────────────────

test('the native audio port plays, pauses, resumes, stops and reports the end', () => {
  const port = nativeAudioPort();
  const events: string[] = [];
  const off = port.subscribe((e) => events.push(e.type));
  port.play('https://cdn.test/a.mp3');
  port.pause();
  port.resume();
  mockPlayer.listener?.({ didJustFinish: false, playing: true, currentTime: 1.2 });
  mockPlayer.listener?.({ didJustFinish: true, playing: false, currentTime: 3 });
  port.stop();
  off();
  expect(mockPlayer.calls).toEqual(['replace:https://cdn.test/a.mp3', 'play', 'pause', 'play', 'pause', 'seek:0']);
  expect(events).toEqual(['position', 'ended']);
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  expect(require('expo-audio').setAudioModeAsync).toHaveBeenCalledWith({ playsInSilentMode: false, interruptionMode: 'duckOthers', shouldPlayInBackground: false, allowsRecording: false });
});

// ── Narration in a lesson ─────────────────────────────────────────────────────

const TOPIC_A = 'fx.chapter-a.topic-a';

/** The fixture's narration is "unavailable" (no audio produced yet); the test marks it ready. */
function readyNarration(r: TestRig): () => void {
  const loaded = r.app.deps.content.load('en', TOPIC_A, 'deep_dive', r.app.examProfileId())!;
  const ref = (loaded.bundle.cards[0] as { narration?: string }).narration!;
  const media = loaded.bundle.media as Record<string, { status: string; url: string | null }>;
  const before = { ...media[ref]! };
  media[ref] = { ...before, status: 'ready', url: 'https://cdn.test/narration-a.mp3' };
  return () => {
    media[ref] = before;
  };
}

test('[Listen] plays card narration, pauses, and goes idle when the track ends', async () => {
  await onboard(rig);
  const restore = readyNarration(rig);
  const tracked = jest.spyOn(rig.app, 'track');
  try {
    await renderRouter(appDir, { initialUrl: `/lesson/${TOPIC_A}` });
    const listen = await screen.findByTestId('lesson-listen', {}, { timeout: 10_000 });
    expect(listen.props.accessibilityLabel).toBe('Listen');
    await fireEvent.press(listen);
    expect(mockPlayer.calls).toContain('replace:https://cdn.test/narration-a.mp3');
    expect(tracked).toHaveBeenCalledWith('narration_played');
    await waitFor(() => expect(screen.getByTestId('lesson-listen').props.accessibilityLabel).toBe('Pause'));
    await act(async () => mockPlayer.listener?.({ didJustFinish: true, playing: false, currentTime: 2 }));
    await waitFor(() => expect(screen.getByTestId('lesson-listen').props.accessibilityLabel).toBe('Listen'));
  } finally {
    restore();
  }
});

test('narration stops when sounds are off and when the app goes to the background', async () => {
  await onboard(rig);
  const restore = readyNarration(rig);
  try {
    await renderRouter(appDir, { initialUrl: `/lesson/${TOPIC_A}` });
    await fireEvent.press(await screen.findByTestId('lesson-listen', {}, { timeout: 10_000 }));
    mockPlayer.calls = [];
    await act(async () => handlers.forEach((h) => h('background')));
    expect(mockPlayer.calls).toEqual(['pause', 'seek:0']);
    await act(async () => handlers.forEach((h) => h('active')));

    await fireEvent.press(screen.getByTestId('lesson-listen'));
    mockPlayer.calls = [];
    await act(async () => rig.app.savePrefs({ sounds: false }));
    expect(mockPlayer.calls).toEqual(['pause', 'seek:0']);
  } finally {
    restore();
  }
});

test('no [Listen] control when the card has no ready narration (all current content)', async () => {
  await onboard(rig);
  await renderRouter(appDir, { initialUrl: `/lesson/${TOPIC_A}` });
  await screen.findByTestId('card-0', {}, { timeout: 10_000 });
  expect(screen.queryByTestId('lesson-listen')).toBeNull();
});

// ── Sims in a lesson ──────────────────────────────────────────────────────────

const LAB = LABS.find((l) => l.id === 'convex-lens-bench')!;

function simCard(): SimCardData {
  return {
    type: 'sim',
    id: 'fx:dd:sim',
    sim: `sim.chapter-a.${LAB.id}`,
    title: 'Lens bench',
    params: { fixture: true, nested: { no: 1 } },
    fallback: { body: 'The image forms where the rays meet.', media: null },
    debrief: null,
    tasks: [
      { id: 't-focus', prompt: 'Find the image distance', measurement: 'image_distance', expected: { value: 20, unit: 'cm', tolerance: { abs: 1 } } },
      { id: 't-mag', prompt: 'Find the magnification', measurement: 'magnification', expected: { value: 2, unit: null, tolerance: { abs: 0.1 } } },
    ],
  } as unknown as SimCardData;
}

function cachedSims(r: TestRig, cached: boolean) {
  const files: SimFiles = {
    folderUri: (id, version) => `file:///docs/sims/${id}/${version}/`,
    exists: (uri) => cached && uri.endsWith('.complete'),
    readText: async () => '',
    writeText: () => undefined,
    download: async () => {
      throw new Error('offline');
    },
    removeFolder: () => undefined,
  };
  const deps = r.app.deps as { simFiles?: SimFiles | null; switches: { simBaseUrl?: string } };
  deps.simFiles = files;
  deps.switches = { ...deps.switches, simBaseUrl: 'https://cdn.test/sims' };
}

async function mountSim(r: TestRig, online: boolean) {
  const card = simCard();
  const actions: SimSlotAction[] = [];
  const node = renderLessonSim(r.app, card, simSlot(card, online, (a) => actions.push(a)));
  if (node) {
    await render(
      <AppProvider app={r.app}>
        <UIProvider mode="light">
          <PlayerProvider value={{ t: (k) => r.app.t(k as never), bundle: { media: {} } as never, resolveMedia: () => undefined, online }}>{node}</PlayerProvider>
        </UIProvider>
      </AppProvider>,
    );
  }
  return { node, actions };
}

const measurement = (name: string, value: number, unit: string): HostEvent => ({
  kind: 'message',
  message: { type: 'measurement', payload: { id: 'm1', name, value, unit } } as never,
});

test('renderSim returns null (static fallback) for a sim the device does not have, or offline and not cached', async () => {
  await rig.app.boot();
  cachedSims(rig, false);
  const card = { ...simCard(), sim: 'sim.chapter-a.fx-sim-b' } as SimCardData;
  expect(renderLessonSim(rig.app, card, simSlot(card, true, () => undefined))).toBeNull();
  expect((await mountSim(rig, false)).node).toBeNull();
});

test('a cached sim runs offline: right and wrong readings, sim-checked tasks, and rotation for a landscape sim', async () => {
  await rig.app.boot();
  cachedSims(rig, true);
  const tracked = jest.spyOn(rig.app, 'track');
  const { node, actions } = await mountSim(rig, false);
  expect(node).not.toBeNull();
  await screen.findByTestId('lesson-sim-loading');
  expect(screen.getByTestId('lesson-sim-rotate')).toBeTruthy();
  expect(lockAsync).toHaveBeenCalledWith(0);
  await waitFor(() => expect(mockSim).not.toBeNull());

  await act(async () => mockSim!.onEvent({ kind: 'ready', payload: { readings: [] } as never, loadMs: 10 }));
  expect(screen.queryByTestId('lesson-sim-loading')).toBeNull();
  expect(screen.getByTestId('lesson-sim-record')).toBeTruthy();

  // Wrong: 30 cm is outside 20 ± 1.
  await act(async () => mockSim!.onEvent(measurement('image_distance', 30, 'cm')));
  expect(screen.getByText('Close, but outside the expected range.')).toBeTruthy();
  // Right, and the unit is converted (0.2 m = 20 cm).
  await act(async () => mockSim!.onEvent(measurement('image_distance', 0.2, 'm')));
  expect(screen.getByText("That's it!")).toBeTruthy();
  // The sim checks the second task itself.
  await act(async () => mockSim!.onEvent({ kind: 'task', progress: { taskId: 't-mag', status: 'correct', tries: 1 } }));
  expect(actions).toEqual([
    { type: 'sim_task', taskId: 't-focus', correct: false },
    { type: 'sim_task', taskId: 't-focus', correct: true },
    { type: 'sim_task', taskId: 't-mag', correct: true },
  ]);
  expect(tracked).toHaveBeenCalledWith('sim_task_result', { card_id: 'fx:dd:sim', sim_id: LAB.id, task_id: 't-focus', result: 'correct' });

  await fireEvent.press(screen.getByText('Not now'));
  expect(screen.queryByTestId('lesson-sim-rotate')).toBeNull();
  await screen.unmount();
  expect(lockAsync).toHaveBeenLastCalledWith(3);
});

test('a sim that fails to start shows the card idea inline with [Try again]', async () => {
  await rig.app.boot();
  cachedSims(rig, true);
  await mountSim(rig, true);
  await waitFor(() => expect(mockSim).not.toBeNull());
  await act(async () => mockSim!.onEvent({ kind: 'timeout', waitedMs: 8000 }));
  expect(screen.getByTestId('lesson-sim-failed')).toBeTruthy();
  expect(screen.getByText('The image forms where the rays meet.')).toBeTruthy();
  mockSim = null;
  await fireEvent.press(screen.getByTestId('lesson-sim-retry'));
  await waitFor(() => expect(mockSim).not.toBeNull());
  expect(screen.getByTestId('lesson-sim-loading')).toBeTruthy();
});

test('little learner players get the native audio player on phones', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { webAudioPort } = require('../src/features/little/media') as typeof import('../src/features/little/media');
  expect(webAudioPort()).toBe(nativeAudioPort());
});
