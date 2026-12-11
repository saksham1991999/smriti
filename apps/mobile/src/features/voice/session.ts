import type { components } from '@smriti/api-client';
import { createStore, type StoreApi } from 'zustand/vanilla';

import type { SmritiApp } from '../../services/app';
import { GeminiLiveTransport } from './live';

type S = components['schemas'];
export type VoiceQuota = S['VoiceQuota'];

/**
 * The realtime voice tutor (AI-13 to AI-15, tutor-social A9). The API mints a short-lived Gemini
 * Live token (`POST /v1/voice/sessions`); a transport streams the mic to it and plays the reply.
 * Phones use `GeminiLiveTransport` (./live); the web preview has none, so AI-13 offers text
 * there. Tests pass a scripted transport.
 */
export interface VoiceTransport {
  readonly available: boolean;
  connect(session: S['VoiceSessionOut'], events: VoiceEvents): Promise<void>;
  setMuted(muted: boolean): void;
  close(): void;
}

export interface VoiceEvents {
  onState(state: 'listening' | 'thinking' | 'speaking'): void;
  onCaption(turn: { role: 'student' | 'tutor'; text: string }): void;
  onDropped(): void;
  /** A tool the tutor called, run through the API; the result goes back to the model. */
  onToolCall?(call: { id: string; name: string; args: Record<string, unknown> }): Promise<Record<string, unknown>>;
}

export type VoiceUnavailable = 'offline' | 'feature_off' | 'pro_required' | 'not_for_age' | 'limit_not_set' | 'daily_limit' | 'not_configured' | 'device' | 'error';

export type VoiceState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'unavailable'; reason: VoiceUnavailable; quota: VoiceQuota | null }
  | { kind: 'connecting'; quota: VoiceQuota }
  | { kind: 'live'; quota: VoiceQuota; activity: 'listening' | 'thinking' | 'speaking'; muted: boolean; startedAt: number }
  | { kind: 'ended'; reason: 'user' | 'session_cap' | 'daily_cap' | 'network'; seconds: number; flashcards: number; quota: VoiceQuota | null };

export const noVoiceTransport: VoiceTransport = {
  available: false,
  connect: async () => undefined,
  setMuted: () => undefined,
  close: () => undefined,
};

/** One voice conversation, from the quota check to the summary. */
export interface VoiceSession {
  readonly store: StoreApi<VoiceState>;
  start(contextRef?: string | null): Promise<void>;
  setMuted(muted: boolean): void;
  end(reason?: 'user' | 'session_cap' | 'daily_cap' | 'network'): Promise<void>;
}

const transports = new WeakMap<SmritiApp, VoiceTransport>();

/** Tests provide a scripted transport. */
export function provideVoiceTransport(app: SmritiApp, t: VoiceTransport): void {
  transports.set(app, t);
}

type Turn = S['TranscriptTurn'];
const TURN_MAX = 4000;
/** A connect that has not opened by then fails like a dropped socket. */
const CONNECT_TIMEOUT_MS = 20_000;

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('connect_timeout')), ms); });
  return Promise.race([work, expired]).finally(() => clearTimeout(timer));
}

export function createVoiceSession(app: SmritiApp): VoiceSession {
  const store = createStore<VoiceState>(() => ({ kind: 'idle' }));
  const live = new GeminiLiveTransport();
  const transport = transports.get(app) ?? (live.available ? live : noVoiceTransport);
  let id: string | null = null;
  let connectStarted = 0;
  let capTimer: ReturnType<typeof setTimeout> | null = null;
  let flashcards = 0;
  // Each start() takes a number; end() or a newer start() makes an older run stale, so it stops and
  // never connects a second session or overwrites the newer state.
  let generation = 0;
  // Live captions, joined per speaker: the transcript AI-15 can show (the server screens and stores it).
  let turns: Turn[] = [];

  const fail = (reason: VoiceUnavailable, quota: VoiceQuota | null) => store.setState({ kind: 'unavailable', reason, quota }, true);
  const caption = ({ role, text }: { role: Turn['role']; text: string }) => {
    const s = store.getState();
    if (s.kind !== 'live' || !text.trim()) return;
    const last = turns[turns.length - 1];
    if (last?.role === role) last.text = `${last.text}${text}`.slice(0, TURN_MAX);
    else if (turns.length < 2000) turns.push({ role, text: text.trimStart().slice(0, TURN_MAX), at_ms: Math.max(0, app.deps.clock() - s.startedAt) });
  };

  const session: VoiceSession = {
    store,
    async start(contextRef = null) {
      const run = ++generation;
      const stale = () => run !== generation;
      const failNow = (reason: VoiceUnavailable, quota: VoiceQuota | null) => (stale() ? undefined : fail(reason, quota));
      if (!app.deps.network.isOnline()) return fail('offline', null);
      store.setState({ kind: 'checking' }, true);
      await app.ensureSession();
      const q = await app.api.GET('/v1/voice/quota').catch(() => null);
      const quota = q?.data ?? null;
      if (!quota) return failNow(q ? 'error' : 'offline', null);
      if (!quota.available) return failNow((quota.reason as VoiceUnavailable | null) ?? 'error', quota);
      if (!transport.available) return failNow('device', quota);
      if (stale()) return;
      store.setState({ kind: 'connecting', quota }, true);
      connectStarted = app.deps.clock();
      const res = await app.api.POST('/v1/voice/sessions', { body: { client_session_id: app.newId(), context_ref: contextRef, exam: app.examProfileId() } }).catch(() => null);
      if (!res?.data) {
        const reason = ((res?.error as { reason?: string } | undefined)?.reason as VoiceUnavailable | undefined) ?? 'error';
        return failNow(reason, quota);
      }
      if (stale()) return;
      const minted = res.data;
      id = minted.id;
      turns = [];
      flashcards = 0;
      try {
        await withTimeout(transport.connect(minted, {
          onState: (activity) => {
            const s = store.getState();
            if (s.kind === 'live') store.setState({ ...s, activity }, true);
          },
          onCaption: caption,
          onDropped: () => void session.end('network'),
          onToolCall: async (call) => {
            const out = await app.api.POST('/v1/voice/sessions/{session_id}/tools', {
              params: { path: { session_id: minted.id } },
              body: { call_id: call.id, name: call.name as S['ToolCallIn']['name'], args: call.args },
            });
            if (!out.data) return { error: 'unavailable' };
            if (call.name === 'queue_cards') flashcards += 1;
            return out.data.result;
          },
        }), CONNECT_TIMEOUT_MS);
      } catch {
        transport.close();
        return failNow('error', quota);
      }
      if (stale()) return transport.close();
      app.track('voice_session_started', { connect_ms: app.deps.clock() - connectStarted });
      store.setState({ kind: 'live', quota, activity: 'listening', muted: false, startedAt: app.deps.clock() }, true);
      // The server sized this session to its cap or to today's time left, whichever is less.
      const daily = minted.quota.remaining_seconds != null && minted.quota.remaining_seconds <= minted.max_seconds;
      capTimer = setTimeout(() => void session.end(daily ? 'daily_cap' : 'session_cap'), minted.max_seconds * 1000);
    },
    setMuted(muted) {
      const s = store.getState();
      if (s.kind !== 'live') return;
      transport.setMuted(muted);
      store.setState({ ...s, muted }, true);
    },
    async end(reason = 'user') {
      const s = store.getState();
      if (s.kind === 'checking' || s.kind === 'connecting') {
        generation += 1;
        transport.close();
        store.setState({ kind: 'idle' }, true);
        return;
      }
      if (s.kind !== 'live') return;
      if (capTimer) clearTimeout(capTimer);
      capTimer = null;
      transport.close();
      const seconds = Math.max(0, Math.round((app.deps.clock() - s.startedAt) / 1000));
      // The summary shows at once; the end call (with the transcript) is best effort.
      store.setState({ kind: 'ended', reason, seconds, flashcards, quota: s.quota }, true);
      if (id) await app.api.POST('/v1/voice/sessions/{session_id}/end', { params: { path: { session_id: id } }, body: { seconds, end_reason: reason, flashcards_made: flashcards, turns } }).catch(() => null);
      app.track('voice_session_ended', { seconds: String(seconds), end_reason: reason === 'session_cap' || reason === 'daily_cap' ? 'cap' : reason });
    },
  };
  return session;
}
