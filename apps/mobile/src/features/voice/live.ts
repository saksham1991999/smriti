import type { components } from '@smriti/api-client';
import { AudioModule, createAudioPlayer, requestRecordingPermissionsAsync, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

import { PLAYBACK_MODE, RECORD_MODE } from '../../platform/audio';
import type { VoiceEvents, VoiceTransport } from './session';

type SessionOut = components['schemas']['VoiceSessionOut'];
type Stream = InstanceType<typeof AudioModule.AudioStream>;

const LIVE_URL = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained';
/** Gemini Live replies in 16-bit mono PCM at 24 kHz. */
const REPLY_RATE = 24000;

interface ServerMessage {
  setupComplete?: unknown;
  serverContent?: {
    modelTurn?: { parts?: { inlineData?: { data?: string; mimeType?: string } }[] };
    inputTranscription?: { text?: string };
    outputTranscription?: { text?: string };
    interrupted?: boolean;
    turnComplete?: boolean;
  };
  toolCall?: { functionCalls?: { id?: string; name?: string; args?: Record<string, unknown> }[] };
  goAway?: unknown;
}

const b64 = globalThis as unknown as { atob(s: string): string; btoa(s: string): string };

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x2000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x2000));
  return b64.btoa(bin);
}

function fromBase64(s: string): Uint8Array {
  const bin = b64.atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** A WAV file around 16-bit mono PCM, so expo-audio can play a reply. */
function wav(chunks: Uint8Array[], rate: number): Uint8Array {
  const size = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(44 + size);
  const v = new DataView(out.buffer);
  const tag = (at: number, s: string) => [...s].forEach((ch, i) => v.setUint8(at + i, ch.charCodeAt(0)));
  tag(0, 'RIFF');
  v.setUint32(4, 36 + size, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  tag(36, 'data');
  v.setUint32(40, size, true);
  let at = 44;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

const modelPath = (m: string) => (m.startsWith('models/') ? m : `models/${m}`);

/**
 * The voice tutor's realtime transport on a phone: the API mints a single-use Gemini Live token
 * (`POST /v1/voice/sessions`, locked to the server's setup), and the phone opens Gemini Live's
 * WebSocket with it. The mic streams 16 kHz PCM (expo-audio `AudioStream`); the tutor's reply
 * arrives as 24 kHz PCM and plays through expo-audio once the turn is complete.
 *
 * Half duplex: the mic closes while the tutor speaks and opens again after, because the iOS
 * stream takes the audio session for recording only and a phone speaker would feed the tutor's
 * own voice back into the mic. So the student cannot talk over the tutor.
 * ponytail: a reply plays after its last chunk arrives (no streamed playback); stream it once
 * expo-audio can play PCM buffers.
 *
 * The API's fake provider (`provider: "fake"`, local development) opens no socket and no mic: the
 * session runs and ends, with no audio (AI-13 "Test voice").
 */
export class GeminiLiveTransport implements VoiceTransport {
  readonly available = Platform.OS !== 'web';
  private ws: WebSocket | null = null;
  private mic: Stream | null = null;
  private micOn = false;
  private player: AudioPlayer | null = null;
  private events: VoiceEvents | null = null;
  private reply: Uint8Array[] = [];
  private replyFile: File | null = null;
  private opened = false;
  private closing = false;
  private muted = false;
  private speaking = false;
  private thinkTimer: ReturnType<typeof setTimeout> | null = null;

  async connect(session: SessionOut, events: VoiceEvents): Promise<void> {
    this.events = events;
    this.closing = false;
    if (session.provider === 'fake') {
      events.onState('listening');
      return;
    }
    const permission = await requestRecordingPermissionsAsync().catch(() => null);
    if (!permission?.granted) throw new Error('mic_denied');
    await setAudioModeAsync(RECORD_MODE);
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(`${LIVE_URL}?access_token=${encodeURIComponent(session.token)}`);
      ws.binaryType = 'arraybuffer';
      this.ws = ws;
      ws.onopen = () => ws.send(JSON.stringify({ setup: { model: modelPath(session.model) } }));
      ws.onmessage = (ev: { data: unknown }) => {
        const raw = typeof ev.data === 'string' ? ev.data : ev.data instanceof ArrayBuffer ? new TextDecoder().decode(ev.data) : '';
        let msg: ServerMessage;
        try {
          msg = JSON.parse(raw) as ServerMessage;
        } catch {
          return;
        }
        if (msg.setupComplete !== undefined && !this.opened) {
          this.opened = true;
          this.syncMic();
          events.onState('listening');
          resolve();
          return;
        }
        this.handle(msg);
      };
      ws.onerror = () => undefined;
      ws.onclose = () => {
        const wasOpen = this.opened;
        this.release();
        if (!wasOpen) reject(new Error('voice_socket_closed'));
        else if (!this.closing) events.onDropped();
      };
    });
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    this.syncMic();
  }

  close() {
    this.closing = true;
    this.ws?.close(1000);
    this.release();
  }

  private send(m: unknown) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  private handle(msg: ServerMessage) {
    const sc = msg.serverContent;
    const ev = this.events;
    if (sc && ev) {
      if (sc.interrupted) this.reply = [];
      if (sc.inputTranscription?.text) {
        ev.onCaption({ role: 'student', text: sc.inputTranscription.text });
        if (this.thinkTimer) clearTimeout(this.thinkTimer);
        // A pause after the student spoke, with no answer yet: the tutor is thinking.
        this.thinkTimer = setTimeout(() => !this.speaking && !this.reply.length && ev.onState('thinking'), 800);
      }
      for (const p of sc.modelTurn?.parts ?? []) {
        if (!p.inlineData?.data || !p.inlineData.mimeType?.startsWith('audio/pcm')) continue;
        if (!this.reply.length) {
          // The tutor started answering: close the mic until the reply has played.
          this.speaking = true;
          this.syncMic();
          ev.onState('speaking');
        }
        this.reply.push(fromBase64(p.inlineData.data));
      }
      if (sc.outputTranscription?.text) ev.onCaption({ role: 'tutor', text: sc.outputTranscription.text });
      if (sc.turnComplete) void this.playReply();
    }
    if (msg.toolCall?.functionCalls?.length && ev) {
      void Promise.all(
        msg.toolCall.functionCalls.map(async (c) => {
          const call = { id: c.id ?? '', name: c.name ?? '', args: c.args ?? {} };
          const response = await (ev.onToolCall?.(call) ?? Promise.resolve({ error: 'unavailable' })).catch(() => ({ error: 'unavailable' }));
          return { id: call.id, name: call.name, response };
        }),
      ).then((functionResponses) => this.send({ toolResponse: { functionResponses } }));
    }
    // ponytail: goAway (the provider is about to close) ends the call as dropped; reconnect with a
    // fresh token (`POST /v1/voice/sessions` with the same client id) if calls run into it.
    if (msg.goAway !== undefined) this.ws?.close(1000);
  }

  private async playReply() {
    const chunks = this.reply;
    this.reply = [];
    if (!chunks.length || this.closing) return this.doneSpeaking();
    try {
      this.replyFile?.delete();
    } catch {
      /* already gone */
    }
    const file = new File(Paths.cache, `voice-reply-${Date.now()}.wav`);
    try {
      if (!file.exists) file.create();
      file.write(wav(chunks, REPLY_RATE));
      this.replyFile = file;
      // The mic stream left the session in record-only mode: back to play-and-record first.
      await setAudioModeAsync(RECORD_MODE);
      if (!this.player) {
        const p = createAudioPlayer(null, { updateInterval: 250 });
        p.addListener('playbackStatusUpdate', (s) => {
          if (s.didJustFinish) this.doneSpeaking();
        });
        this.player = p;
      }
      this.player.replace({ uri: file.uri });
      this.player.play();
    } catch {
      this.doneSpeaking();
    }
  }

  private doneSpeaking() {
    this.speaking = false;
    if (this.closing) return;
    this.syncMic();
    this.events?.onState('listening');
  }

  /** The mic is open only while connected, not muted and not speaking. */
  private syncMic() {
    const want = this.opened && !this.closing && !this.muted && !this.speaking;
    if (want === this.micOn) return;
    this.micOn = want;
    if (!want) {
      this.mic?.stop();
      return;
    }
    if (!this.mic) {
      const mic = new AudioModule.AudioStream({ sampleRate: 16000, channels: 1, encoding: 'int16' });
      mic.addListener('audioStreamBuffer', (b) => {
        if (this.micOn) this.send({ realtimeInput: { audio: { data: toBase64(b.data), mimeType: `audio/pcm;rate=${b.sampleRate}` } } });
      });
      this.mic = mic;
    }
    this.mic.start().catch(() => {
      this.micOn = false;
    });
  }

  private release() {
    if (this.thinkTimer) clearTimeout(this.thinkTimer);
    this.thinkTimer = null;
    this.opened = false;
    this.micOn = false;
    this.mic?.stop();
    this.mic?.release();
    this.mic = null;
    this.player?.pause();
    this.player?.release();
    this.player = null;
    this.reply = [];
    try {
      this.replyFile?.delete();
    } catch {
      /* already gone */
    }
    this.replyFile = null;
    this.ws = null;
    setAudioModeAsync(PLAYBACK_MODE).catch(() => undefined);
  }
}
