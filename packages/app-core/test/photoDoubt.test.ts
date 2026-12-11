import { toTutorEvent, type components, type SseEvent, type TutorStreamEvent } from '@smriti/api-client';
import { describe, expect, it, vi } from 'vitest';

import {
  PhotoDoubtSession,
  initialPhotoDoubt,
  photoDoubtGate,
  reducePhotoDoubt,
  type DoubtPhotoWire,
  type DoubtSimilarWire,
  type DoubtSolveWire,
  type DoubtStreamEvent,
  type PhotoDoubtEvent,
  type PhotoDoubtPort,
} from '../src';

// Compile-time checks against the generated client and its SSE helpers.
type S = components['schemas'];
export const photoFits = (p: S['DoubtPhotoOut']): DoubtPhotoWire => p;
export const similarFits = (p: S['DoubtSimilarOut']): DoubtSimilarWire => p;
export const solveBodyFits = (b: DoubtSolveWire): S['DoubtSolve'] => b;
export const eventFits = (e: TutorStreamEvent): DoubtStreamEvent => e;
export const streamFits = (g: AsyncGenerator<TutorStreamEvent>): AsyncIterable<DoubtStreamEvent> => g;

const PHOTO = { uri: 'file:///photo.jpg' };
const read = (o: Partial<DoubtPhotoWire> = {}): DoubtPhotoWire => ({ id: 'p1', status: 'read', reason: null, question_text: 'Q?', subject: 'maths', session_id: null, ...o });
const SIMILAR: DoubtSimilarWire = { photo_id: 'p1', concepts: [{ id: 'c1', name: { en: 'n', hi: 'न' }, topic_id: 't1' }], question_ids: ['q1', 'q2'] };
const ok: DoubtStreamEvent[] = [
  { type: 'session', sessionId: 's1', resumed: false },
  { type: 'delta', text: 'Hint ' },
  { type: 'delta', text: 'one.' },
  { type: 'chips', items: ['show_full_solution'] },
  { type: 'done', data: { status: 'ok' } },
];
const apiErr = (status: number, code: string, extra: Record<string, unknown> = {}) => Object.assign(new Error(code), { status, code, problem: { status, code, ...extra } });

type Step<T> = T | Error;
/**
 * Behaves like the server (services/tutor.py `_replay`): a stream that sent events stored the
 * message, so the same client_message_id gets the stored result again, never a new answer. A
 * request that threw before any event stored nothing.
 */
function fakePort(a: { upload?: Step<DoubtPhotoWire>[]; solve?: Step<DoubtStreamEvent[]>[]; similar?: Step<DoubtSimilarWire>[] }) {
  const uploads: string[] = [];
  const bodies: DoubtSolveWire[] = [];
  const stored = new Map<string, DoubtStreamEvent[]>();
  const take = <T>(list: Step<T>[] | undefined, name: string): T => {
    const v = list?.shift();
    if (v === undefined) throw new Error(`no ${name} answer`);
    if (v instanceof Error) throw v;
    return v;
  };
  const replay = (events: DoubtStreamEvent[]): DoubtStreamEvent[] => {
    const done = events.find((e) => e.type === 'done');
    if (!done) return [{ type: 'error', code: 'in_progress', retry: false }, { type: 'done', data: {} }];
    const failed = events.some((e) => e.type === 'error');
    return [{ type: 'done', data: { status: failed ? 'error' : (done as { data: Record<string, unknown> }).data.status, replayed: true } }];
  };
  const port: PhotoDoubtPort<typeof PHOTO> = {
    upload: async (_p, key) => (uploads.push(key), take(a.upload, 'upload')),
    solveStream: (_id, body) => {
      bodies.push(body);
      const seen = stored.get(body.client_message_id);
      const events = seen ? replay(seen) : take(a.solve, 'solve');
      if (!seen) stored.set(body.client_message_id, events);
      return (async function* () {
        for (const e of events) yield e;
      })();
    },
    similar: async () => take(a.similar, 'similar'),
  };
  return { port, uploads, bodies };
}

function session(a: Parameters<typeof fakePort>[0], o: { online?: boolean; queueable?: boolean } = {}) {
  const fake = fakePort(a);
  const events: PhotoDoubtEvent[] = [];
  let n = 0;
  const s = new PhotoDoubtSession({
    port: fake.port,
    newId: () => `id-${++n}`,
    online: o.online ?? true,
    queueable: o.queueable ?? false,
    exam: 'jee-main-2027',
    revealText: 'Show full solution',
    onEvent: (e) => events.push(e),
  });
  return { s, events, ...fake, steps: () => events.map((e) => e.props.step) };
}

async function toConfirm(t: ReturnType<typeof session>) {
  t.s.pick();
  t.s.picked(PHOTO);
  await t.s.use();
}

describe('photo doubt gate', () => {
  it('under 13, free, and a minor without the guardian uploads scope are blocked', () => {
    expect(photoDoubtGate({ isPro: true, ageBand: '10_12', consentScopes: null })).toEqual({ code: 'photo_doubt_not_for_age' });
    expect(photoDoubtGate({ isPro: true, ageBand: 'u10', consentScopes: null })).toEqual({ code: 'photo_doubt_not_for_age' });
    expect(photoDoubtGate({ isPro: false, ageBand: '18p', consentScopes: null })).toEqual({ code: 'pro_required' });
    expect(photoDoubtGate({ isPro: true, ageBand: '13_17', consentScopes: ['account'] })).toEqual({ code: 'guardian_consent_required', scope: 'uploads' });
    expect(photoDoubtGate({ isPro: true, ageBand: '13_17', consentScopes: ['account', 'uploads'] })).toBeNull();
    expect(photoDoubtGate({ isPro: true, ageBand: '18p', consentScopes: null })).toBeNull();
    expect(initialPhotoDoubt({ online: true, queueable: false, block: { code: 'pro_required' } }).phase).toBe('blocked');
  });
});

describe('photo doubt: capture, read, solve', () => {
  it('picks, uploads with one key, confirms, edits, solves hints first, then shows the full solution', async () => {
    const t = session({ upload: [read()], solve: [ok, [{ type: 'delta', text: 'Full.' }, { type: 'done', data: { status: 'ok' } }]], similar: [SIMILAR] });
    expect(t.s.pick().phase).toBe('picking');
    expect(t.s.picked(PHOTO)).toMatchObject({ phase: 'cropping', uploadKey: 'id-1' });
    await t.s.use();
    expect(t.uploads).toEqual(['id-1']);
    expect(t.s.state).toMatchObject({ phase: 'confirm', questionText: 'Q?', subject: 'maths', photoId: 'p1' });
    t.s.edit('Q2?');
    t.s.edit('Q3?');
    await t.s.solve();
    expect(t.bodies[0]).toEqual({ client_message_id: 'id-2', input: 'typed', text: 'Q3?', question_text: 'Q3?', reveal: false, exam: 'jee-main-2027' });
    expect(t.s.state).toMatchObject({ phase: 'done', answer: 'Hint one.', sessionId: 's1', revealed: false, chips: ['show_full_solution'] });
    // Similar questions load once, after the first answer.
    expect(t.s.state.similar).toEqual({ status: 'ready', concepts: [{ id: 'c1', name: { en: 'n', hi: 'न' }, topicId: 't1' }], questionIds: ['q1', 'q2'] });
    await t.s.solve(true);
    expect(t.bodies[1]).toMatchObject({ client_message_id: 'id-3', text: 'Show full solution', question_text: 'Q3?', reveal: true });
    expect(t.s.state).toMatchObject({ phase: 'done', answer: 'Full.', revealed: true });
    // Once revealed there is nothing more to reveal.
    await t.s.solve(true);
    expect(t.bodies).toHaveLength(2);
    expect(t.steps()).toEqual(['upload', 'read_ok', 'edited', 'solved', 'solved']);
  });

  it('unreadable, rejected and a refused file show the AI-18 error; [Retake] starts again', async () => {
    const t = session({ upload: [read({ status: 'unreadable', reason: 'blurry', question_text: null }), read({ status: 'rejected', reason: 'personal' }), apiErr(413, 'photo_too_large')] });
    await toConfirm(t);
    expect(t.s.state).toMatchObject({ phase: 'unreadable', unreadable: { status: 'unreadable', reason: 'blurry' } });
    expect(t.s.retake()).toMatchObject({ phase: 'picking', photoId: null, uploadKey: null });
    t.s.picked(PHOTO);
    await t.s.use();
    expect(t.s.state.unreadable).toEqual({ status: 'rejected', reason: 'personal' });
    await toConfirm(t);
    expect(t.s.state.unreadable).toEqual({ status: 'unreadable', reason: 'photo_too_large' });
    expect(t.events.filter((e) => e.props.step === 'read_failed').map((e) => e.props.fail_reason)).toEqual(['blurry', 'personal', 'photo_too_large']);
  });

  it('a delta-replace stream keeps only the rewrite; crisis and refusal end on the safety card', async () => {
    const t = session({
      upload: [read()],
      solve: [
        [{ type: 'delta', text: 'x' }, { type: 'replace', text: 'safe' }, { type: 'done', data: { status: 'ok' } }],
      ],
      similar: [SIMILAR],
    });
    await toConfirm(t);
    await t.s.solve();
    expect(t.s.state.answer).toBe('safe');
    const c = session({ upload: [read()], solve: [[{ type: 'safety', kind: 'crisis', helplines: [{ name: 'h', number: '1' }], chips: [] }, { type: 'done', data: { status: 'crisis' } }]] });
    await toConfirm(c);
    await c.s.solve();
    expect(c.s.state).toMatchObject({ phase: 'safety', safety: { kind: 'crisis', helplines: [{ name: 'h', number: '1' }] } });
    expect(c.s.state.similar.status).toBe('idle');
    const r = session({ upload: [read()], solve: [[{ type: 'done', data: { status: 'refused' } }]] });
    await toConfirm(r);
    await r.s.solve();
    expect(r.s.state).toMatchObject({ phase: 'safety', safety: { kind: 'refusal' } });
  });
});

describe('photo doubt: errors, offline, blocks', () => {
  it('an upload error retries with the same Idempotency-Key', async () => {
    const t = session({ upload: [apiErr(503, 'ai_unavailable'), read()] });
    await toConfirm(t);
    expect(t.s.state).toMatchObject({ phase: 'error', error: { step: 'upload', code: 'ai_unavailable' } });
    await t.s.retry();
    expect(t.uploads).toEqual(['id-1', 'id-1']);
    expect(t.s.state.phase).toBe('confirm');
  });

  it('after a failure the server reported (an error event, a cut stream), [Try again] uses a new client_message_id', async () => {
    const t = session({
      upload: [read()],
      solve: [ok, [{ type: 'delta', text: 'part' }, { type: 'error', code: 'ai_unavailable', retry: true }], [{ type: 'delta', text: 'cut' }], [{ type: 'delta', text: 'Full.' }, { type: 'done', data: { status: 'ok' } }]],
      similar: [SIMILAR],
    });
    await toConfirm(t);
    await t.s.solve();
    await t.s.solve(true);
    expect(t.s.state).toMatchObject({ phase: 'error', error: { step: 'solve', code: 'ai_unavailable' }, answer: 'Hint one.', revealed: false });
    await t.s.retry();
    expect(t.s.state).toMatchObject({ phase: 'error', error: { code: 'stream_ended' }, answer: 'Hint one.' });
    await t.s.retry();
    expect(t.s.state).toMatchObject({ phase: 'done', answer: 'Full.', revealed: true });
    expect(t.bodies.map((b) => b.client_message_id)).toEqual(['id-2', 'id-3', 'id-4', 'id-5']);
  });

  it('a request that threw before any event keeps its client_message_id (the server stored nothing)', async () => {
    const t = session({ upload: [read()], solve: [apiErr(503, 'ai_unavailable'), ok], similar: [SIMILAR] });
    await toConfirm(t);
    await t.s.solve();
    expect(t.s.state).toMatchObject({ phase: 'error', error: { step: 'solve', code: 'ai_unavailable' } });
    await t.s.retry();
    expect(t.s.state.phase).toBe('done');
    expect(t.bodies.map((b) => b.client_message_id)).toEqual(['id-2', 'id-2']);
  });

  it('two quick calls make one request: the upload key and the solve id are never sent twice at once', async () => {
    const t = session({ upload: [read()], solve: [ok], similar: [SIMILAR] });
    t.s.pick();
    t.s.picked(PHOTO);
    await Promise.all([t.s.use(), t.s.use(), t.s.retry()]);
    expect(t.uploads).toEqual(['id-1']);
    await Promise.all([t.s.solve(), t.s.solve(), t.s.retry(), t.s.loadSimilar()]);
    expect(t.bodies).toHaveLength(1);
    expect(t.s.state).toMatchObject({ phase: 'done', similar: { status: 'ready' } });
  });

  it('any 403 (parent switch, time limit) blocks without [Try again]', async () => {
    const up = session({ upload: [apiErr(403, 'parent_turned_off')] });
    await toConfirm(up);
    expect(up.s.state).toMatchObject({ phase: 'blocked', block: { code: 'parent_turned_off' }, error: null });
    const solve = session({ upload: [read()], solve: [apiErr(403, 'time_limit_reached')] });
    await toConfirm(solve);
    await solve.s.solve();
    expect(solve.s.state).toMatchObject({ phase: 'blocked', block: { code: 'time_limit_reached' } });
    await solve.s.retry();
    expect(solve.bodies).toHaveLength(1);
  });

  it('the photo is let go once read or refused, and kept only for [Try again] or the offline queue', async () => {
    const t = session({ upload: [read()] });
    await toConfirm(t);
    expect(t.s.pendingPhoto).toBeNull();
    const r = session({ upload: [read({ status: 'rejected', reason: 'personal' })] });
    await toConfirm(r);
    expect(r.s.pendingPhoto).toBeNull();
    const e = session({ upload: [apiErr(503, 'ai_unavailable'), apiErr(403, 'guardian_consent_required')] });
    await toConfirm(e);
    expect(e.s.pendingPhoto).toBe(PHOTO);
    await e.s.retry();
    expect(e.s.pendingPhoto).toBeNull();
  });

  it('dispose() and cancel() abort the solve stream; late events are ignored', async () => {
    const signals: AbortSignal[] = [];
    const port: PhotoDoubtPort<typeof PHOTO, AbortSignal> = {
      upload: async () => read(),
      solveStream: (_id, _body, signal) => {
        if (signal) signals.push(signal);
        return (async function* () {
          yield { type: 'delta' as const, text: 'part' };
          await new Promise((_r, reject) => signal?.addEventListener('abort', () => reject(new Error('aborted'))));
        })();
      },
      similar: async () => SIMILAR,
    };
    const make = () => new PhotoDoubtSession({ port, newId: () => 'id', online: true, queueable: false, revealText: 'R', abortController: () => new AbortController() });
    const a = make();
    a.pick();
    a.picked(PHOTO);
    await a.use();
    const solving = a.solve();
    await vi.waitFor(() => expect(a.state.answer).toBe('part'));
    a.cancel();
    await solving;
    expect(signals[0]?.aborted).toBe(true);
    expect(a.state).toMatchObject({ phase: 'confirm', answer: '', pendingSolve: null });
    const b = make();
    b.pick();
    b.picked(PHOTO);
    await b.use();
    const streaming = b.solve();
    await vi.waitFor(() => expect(b.state.phase).toBe('streaming'));
    b.dispose();
    await streaming;
    expect(signals[1]?.aborted).toBe(true);
    expect(b.state.phase).toBe('streaming');
    expect(b.pendingPhoto).toBeNull();
  });

  it('offline: the photo waits (queueable on mobile) and goes with the same key once online', async () => {
    const t = session({ upload: [read()] }, { online: false, queueable: true });
    await toConfirm(t);
    expect(t.s.state).toMatchObject({ phase: 'offline', queueable: true });
    expect(t.s.pendingPhoto).toBe(PHOTO);
    expect(t.uploads).toEqual([]);
    await t.s.retry();
    expect(t.s.state.phase).toBe('offline');
    t.s.setOnline(true);
    await t.s.retry();
    expect(t.uploads).toEqual(['id-1']);
    expect(t.s.state.phase).toBe('confirm');
    expect(t.s.pendingPhoto).toBeNull();
    // Web: not queueable, the same state with [Try again] later.
    expect(session({}, { online: false }).s.state.queueable).toBe(false);
  });

  it('the server blocks: consent (with its scope), Pro, the fair-use cap on upload or mid-stream', async () => {
    const consent = session({ upload: [apiErr(403, 'guardian_consent_required', { scope: 'uploads' })] });
    await toConfirm(consent);
    expect(consent.s.state).toMatchObject({ phase: 'blocked', block: { code: 'guardian_consent_required', scope: 'uploads' } });
    expect(consent.s.pick().phase).toBe('blocked');
    const pro = session({ upload: [apiErr(403, 'pro_required', { paywall_source: 'photo_doubt' })] });
    await toConfirm(pro);
    expect(pro.s.state.block).toEqual({ code: 'pro_required' });
    const cap = session({ upload: [read()], solve: [[{ type: 'delta', text: 'x' }, { type: 'quota_exhausted', data: {} }]] });
    await toConfirm(cap);
    await cap.s.solve();
    expect(cap.s.state).toMatchObject({ phase: 'blocked', block: { code: 'quota_exhausted' }, answer: '' });
  });

  it('similar questions: empty hides the button; an error can be retried', async () => {
    const t = session({ upload: [read()], solve: [ok], similar: [apiErr(503, 'x'), { photo_id: 'p1', concepts: [], question_ids: [] }] });
    await toConfirm(t);
    await t.s.solve();
    expect(t.s.state.similar.status).toBe('error');
    await t.s.loadSimilar();
    expect(t.s.state.similar.status).toBe('empty');
    await t.s.loadSimilar();
    expect(t.s.state.similar.status).toBe('empty');
  });

  it('offline in confirm: [Solve this] does nothing', () => {
    let st = reducePhotoDoubt(initialPhotoDoubt({ online: true, queueable: false }), { type: 'pick' });
    st = reducePhotoDoubt(st, { type: 'picked', key: 'k' });
    st = reducePhotoDoubt(st, { type: 'use' });
    st = reducePhotoDoubt(st, { type: 'uploaded', photo: read() });
    st = reducePhotoDoubt(st, { type: 'online', online: false });
    expect(reducePhotoDoubt(st, { type: 'solve', clientMessageId: 'm', reveal: false }).phase).toBe('confirm');
  });
});

describe('photo doubt: the SSE contract', () => {
  it("api-client's toTutorEvent output drives the machine end to end", () => {
    const raw: SseEvent[] = [
      { event: 'session', data: JSON.stringify({ session_id: 's9', resumed: true }) },
      { event: 'delta', data: JSON.stringify({ text: 'a' }) },
      { event: 'citations', data: JSON.stringify({ items: [{ id: 'x' }] }) },
      { event: 'delta', data: JSON.stringify({ text: 'b' }) },
      { event: 'quota', data: JSON.stringify({ used: 3, limit: 50, remaining: 47, unlimited: false }) },
      { event: 'unknown_future', data: '{}' },
      { event: 'done', data: JSON.stringify({ status: 'ok' }) },
    ];
    let st = reducePhotoDoubt(initialPhotoDoubt({ online: true, queueable: false }), { type: 'pick' });
    st = reducePhotoDoubt(st, { type: 'picked', key: 'k' });
    st = reducePhotoDoubt(st, { type: 'use' });
    st = reducePhotoDoubt(st, { type: 'uploaded', photo: read() });
    st = reducePhotoDoubt(st, { type: 'solve', clientMessageId: 'm', reveal: false });
    for (const e of raw.map(toTutorEvent)) if (e) st = reducePhotoDoubt(st, { type: 'stream', event: e });
    expect(st).toMatchObject({ phase: 'done', sessionId: 's9', answer: 'ab', citations: [{ id: 'x' }], quota: { remaining: 47 } });
  });
});
