import type { AudioEvent, AudioPort } from '@smriti/lesson-core';
import { AudioModule, createAudioPlayer, RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, type AudioMode, type AudioPlayer, type RecordingOptions } from 'expo-audio';
import { File } from 'expo-file-system';
import { Platform } from 'react-native';

/**
 * Audio out (read-aloud, lesson narration) and in (dictation). The web build uses the browser's
 * own audio element and MediaRecorder. Native audio out plays through expo-audio
 * (`nativeAudioPort`); native audio in records a short AAC file with expo-audio (`nativeAudioIn`),
 * reads it into memory and deletes it, so no recording stays on the phone.
 */
export interface AudioOut {
  readonly available: boolean;
  play(url: string): Promise<void>;
  stop(): void;
}

/** A finished recording: a Blob on web, the file's bytes on a phone (both are fetch bodies). */
export interface RecordedAudio {
  data: Blob | Uint8Array;
  mime: string;
}

export interface Recording {
  stop(): Promise<RecordedAudio | null>;
  cancel(): void;
}

export interface AudioIn {
  readonly available: boolean;
  /** null when the permission is refused (AI-12). Recording stops by itself after `maxSeconds`. */
  start(maxSeconds?: number): Promise<Recording | null>;
}

/** The app's normal mode: the silent switch silences it, other audio ducks, no background, no mic. */
export const PLAYBACK_MODE: Partial<AudioMode> = { playsInSilentMode: false, interruptionMode: 'duckOthers', shouldPlayInBackground: false, allowsRecording: false };
/** While the mic is open (iOS needs `playsInSilentMode` with recording). */
export const RECORD_MODE: Partial<AudioMode> = { playsInSilentMode: true, interruptionMode: 'doNotMix', shouldPlayInBackground: false, allowsRecording: true };

interface BrowserAudio {
  play(): Promise<void>;
  pause(): void;
}

type G = typeof globalThis & {
  Audio?: new (src: string) => BrowserAudio;
  MediaRecorder?: new (stream: unknown) => { start(): void; stop(): void; ondataavailable: ((e: { data: Blob }) => void) | null; onstop: (() => void) | null; mimeType: string };
  navigator?: { mediaDevices?: { getUserMedia(c: { audio: boolean }): Promise<{ getTracks(): { stop(): void }[] }> } };
};

/** Read-aloud on the web: the same audio element player as narration. */
export class WebAudioOut implements AudioOut {
  private readonly port = htmlAudioPort();
  get available() {
    return this.port !== undefined;
  }
  async play(url: string) {
    this.port?.play(url);
  }
  stop() {
    this.port?.stop();
  }
}

export class WebAudioIn implements AudioIn {
  get available() {
    const g = globalThis as G;
    return typeof g.MediaRecorder === 'function' && !!g.navigator?.mediaDevices;
  }
  async start(): Promise<Recording | null> {
    const g = globalThis as G;
    if (!g.MediaRecorder || !g.navigator?.mediaDevices) return null;
    const stream = await g.navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => null);
    if (!stream) return null;
    const rec = new g.MediaRecorder(stream);
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => chunks.push(e.data);
    rec.start();
    const done = () => stream.getTracks().forEach((t) => t.stop());
    return {
      stop: () =>
        new Promise((resolve) => {
          rec.onstop = () => {
            done();
            resolve(chunks.length ? { data: new Blob(chunks, { type: rec.mimeType }), mime: rec.mimeType || 'audio/webm' } : null);
          };
          rec.stop();
        }),
      cancel: () => {
        rec.onstop = done;
        rec.stop();
      },
    };
  }
}

let shared: AudioPort | null = null;

/**
 * Native audio out on expo-audio: one player for lesson narration and read-aloud, so a new sound
 * replaces the last one. Audio mode: the silent switch silences it (`playsInSilentMode: false`),
 * other apps' audio is lowered while it speaks and comes back after (`duckOthers`), it never
 * plays in the background (`shouldPlayInBackground: false`) and never records.
 */
export function nativeAudioPort(): AudioPort {
  if (shared) return shared;
  let player: AudioPlayer | null = null;
  const listeners = new Set<(e: AudioEvent) => void>();
  const emit = (e: AudioEvent) => listeners.forEach((l) => l(e));
  const ensure = () => {
    if (player) return player;
    setAudioModeAsync(PLAYBACK_MODE).catch(() => undefined);
    const p = createAudioPlayer(null, { updateInterval: 250 });
    p.addListener('playbackStatusUpdate', (s) => {
      if (s.didJustFinish) emit({ type: 'ended' });
      else if (s.playing) emit({ type: 'position', ms: Math.round(s.currentTime * 1000) });
    });
    player = p;
    return p;
  };
  shared = {
    play(src) {
      const p = ensure();
      p.replace({ uri: src });
      p.play();
    },
    pause: () => player?.pause(),
    resume: () => player?.play(),
    stop() {
      if (!player) return;
      player.pause();
      player.seekTo(0).catch(() => undefined);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
  return shared;
}

/** Read-aloud on the native player. */
export const nativeAudioOut: AudioOut = {
  available: true,
  play: async (url) => nativeAudioPort().play(url),
  stop: () => nativeAudioPort().stop(),
};

/** Mono 16 kHz AAC: enough for speech-to-text, and two minutes stay well under the API's 10 MB cap. */
function speechRecordingOptions(): Partial<RecordingOptions> {
  const preset = RecordingPresets.HIGH_QUALITY;
  // The native recorder takes the platform options flattened in (what expo-audio's hook does).
  return { extension: preset.extension, sampleRate: 16000, numberOfChannels: 1, bitRate: 32000, isMeteringEnabled: false, ...(Platform.OS === 'ios' ? preset.ios : preset.android) } as Partial<RecordingOptions>;
}

/**
 * Dictation on the phone (expo-audio). Asks for the mic, records until `stop()` or `maxSeconds`,
 * then returns the bytes and deletes the file; `cancel()` deletes it unread. The audio mode goes
 * back to `PLAYBACK_MODE` either way.
 */
export const nativeAudioIn: AudioIn = {
  available: true,
  async start(maxSeconds = 120) {
    const permission = await requestRecordingPermissionsAsync().catch(() => null);
    if (!permission?.granted) return null;
    let recorder: InstanceType<typeof AudioModule.AudioRecorder> | null = null;
    try {
      await setAudioModeAsync(RECORD_MODE);
      recorder = new AudioModule.AudioRecorder(speechRecordingOptions());
      await recorder.prepareToRecordAsync();
      recorder.record({ forDuration: maxSeconds });
    } catch {
      recorder?.release();
      await setAudioModeAsync(PLAYBACK_MODE).catch(() => undefined);
      return null;
    }
    const rec = recorder;
    let done = false;
    const finish = async (keep: boolean): Promise<RecordedAudio | null> => {
      if (done) return null;
      done = true;
      await rec.stop().catch(() => undefined);
      const uri = rec.uri;
      rec.release();
      await setAudioModeAsync(PLAYBACK_MODE).catch(() => undefined);
      if (!uri) return null;
      const file = new File(uri);
      try {
        if (!keep || !file.exists) return null;
        const bytes = await file.bytes();
        return bytes.length ? { data: bytes, mime: 'audio/mp4' } : null;
      } catch {
        return null;
      } finally {
        try {
          file.delete();
        } catch {
          /* Already gone: the cache can be cleared by the OS. */
        }
      }
    };
    return { stop: () => finish(true), cancel: () => void finish(false) };
  },
};

/** No audio (tests and builds without a player). */
export const noAudioOut: AudioOut = { available: false, play: async () => undefined, stop: () => undefined };
export const noAudioIn: AudioIn = { available: false, start: async () => null };

/** The browser's audio element as a lesson-core `AudioPort` (song tracks, narration, prompts, read-aloud). */
function htmlAudioPort(): AudioPort | undefined {
  if (typeof Audio === 'undefined') return undefined;
  let el: HTMLAudioElement | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  const listeners = new Set<(e: AudioEvent) => void>();
  const emit = (e: AudioEvent) => listeners.forEach((l) => l(e));
  const stopTimer = () => {
    if (timer) clearInterval(timer);
    timer = null;
  };
  const startTimer = () => {
    stopTimer();
    timer = setInterval(() => el && emit({ type: 'position', ms: Math.round(el.currentTime * 1000) }), 250);
  };
  return {
    play(src) {
      el?.pause();
      el = new Audio(src);
      el.onended = () => {
        stopTimer();
        emit({ type: 'ended' });
      };
      el.onerror = () => {
        stopTimer();
        emit({ type: 'error' });
      };
      el.play().then(startTimer, () => emit({ type: 'error' }));
    },
    pause() {
      el?.pause();
      stopTimer();
    },
    resume() {
      el?.play().then(startTimer, () => emit({ type: 'error' }));
    },
    stop() {
      el?.pause();
      el = null;
      stopTimer();
    },
    subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}

/** Narration and activity audio: the browser's audio element on web, expo-audio on phones. */
export function audioPort(): AudioPort | undefined {
  return Platform.OS === 'web' ? htmlAudioPort() : nativeAudioPort();
}
