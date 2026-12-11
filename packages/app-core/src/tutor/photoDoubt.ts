/**
 * Photo doubt, AI-16 to AI-19 (contract `docs/contracts/photo-doubt.md`, tutor-social §A10): one
 * state machine for web and mobile. A pure reducer plus `PhotoDoubtSession`, which calls the
 * host's `PhotoDoubtPort` (api-client `uploadDoubtPhoto`, `streamPhotoDoubtSolve`, the similar
 * GET). No platform code: the photo itself is an opaque value the app picks and prepares.
 *
 *   idle -> picking -> cropping -> uploading (upload and read) -> confirm | unreadable
 *   confirm -> solving -> streaming -> done (hints first; [Show full solution] solves again)
 *   uploading | solving -> error ([Try again] reuses the key or client_message_id) | blocked
 *   cropping (offline) -> offline (`queueable`: the mobile app may queue it; it calls `retry`)
 *   done -> similar questions load once (`similar`)
 */
// ── Wire (snake_case). api-client's `DoubtPhotoOut`, `DoubtSimilarOut` and `DoubtSolve` fit. ─

export interface DoubtPhotoWire {
  id: string;
  status: 'read' | 'unreadable' | 'rejected' | 'solved';
  reason?: string | null;
  question_text?: string | null;
  subject?: string | null;
  session_id?: string | null;
  created_at?: string;
}

export interface DoubtSimilarWire {
  photo_id: string;
  concepts: { id: string; name: Record<string, string>; topic_id: string }[];
  question_ids: string[];
}

/** `POST /v1/ai/doubt-photos/{id}/solve` body (the tutor's `MessageIn` plus the photo fields). */
export interface DoubtSolveWire {
  client_message_id: string;
  text: string;
  input: 'typed' | 'chip' | 'prefill';
  chip_id?: string | null;
  question_text?: string | null;
  reveal: boolean;
  exam?: string | null;
}

/**
 * The solve stream's events, by the names of api-client's `TutorStreamEvent` (`toTutorEvent`):
 * that type fits this one, so `streamPhotoDoubtSolve` plugs straight into the port.
 */
export type DoubtStreamEvent =
  | { type: 'session'; sessionId: string; resumed: boolean }
  | { type: 'delta' | 'replace'; text: string }
  | { type: 'safety'; kind: string; helplines: readonly Record<string, string>[]; chips: readonly string[]; category?: string }
  | { type: 'citations' | 'chips'; items: readonly unknown[] }
  | { type: 'quota'; quota: unknown }
  | { type: 'quota_exhausted'; data: Record<string, unknown> }
  | { type: 'error'; code: string; retry: boolean }
  | { type: 'done'; data: Record<string, unknown> };

/**
 * What the app implements with api-client. `P` is the app's prepared photo (a Blob on the web, a
 * file uri on the phone). Errors must look like api-client's `ApiError` (`status`, `code`,
 * `problem`); an error with no `status` is a network error.
 */
export interface PhotoDoubtPort<P, Sig = unknown> {
  /** `POST /v1/ai/doubt-photos?exam=` with the `Idempotency-Key` (upload and read). */
  upload(photo: P, idempotencyKey: string): Promise<DoubtPhotoWire>;
  /** `POST /v1/ai/doubt-photos/{id}/solve` as events (api-client `streamPhotoDoubtSolve`). */
  solveStream(photoId: string, body: DoubtSolveWire, signal?: Sig): AsyncIterable<DoubtStreamEvent>;
  /** `GET /v1/ai/doubt-photos/{id}/similar`. */
  similar(photoId: string): Promise<DoubtSimilarWire>;
}

// ── Who can use it (checked on the device first; the server checks again) ────────────────

export interface PhotoDoubtAccess {
  isPro: boolean;
  /** `u10`, `10_12`, `13_17` or `18p`. */
  ageBand: string;
  /** The guardian consent scopes (`GET /v1/guardian/consent`), or null when not loaded. */
  consentScopes: readonly string[] | null;
}

/**
 * The block before AI-16 opens, or null. Under 13: `photo_doubt_not_for_age` (no price, R15).
 * Free: `pro_required`. Under 18 without the guardian's `uploads` scope: `guardian_consent_required`.
 */
export function photoDoubtGate(a: PhotoDoubtAccess): PhotoDoubtBlock | null {
  if (a.ageBand === 'u10' || a.ageBand === '10_12') return { code: 'photo_doubt_not_for_age' };
  if (!a.isPro) return { code: 'pro_required' };
  if (a.ageBand !== '18p' && !(a.consentScopes ?? []).includes('uploads')) return { code: 'guardian_consent_required', scope: 'uploads' };
  return null;
}

// ── State ────────────────────────────────────────────────────────────────────────────────

export type PhotoDoubtPhase =
  | 'idle'
  | 'picking'
  | 'cropping'
  | 'uploading'
  | 'confirm'
  | 'unreadable'
  | 'solving'
  | 'streaming'
  | 'done'
  | 'safety'
  | 'error'
  | 'offline'
  | 'blocked';

/**
 * `pro_required`, `photo_doubt_not_for_age`, `guardian_consent_required` (`scope: uploads`),
 * `quota_exhausted`, or any other 403 code (`parent_turned_off`, `time_limit_reached`, …). No [Try again].
 */
export interface PhotoDoubtBlock {
  code: string;
  scope?: string;
}

export interface PhotoDoubtEvent {
  name: 'photo_doubt_step';
  props: { step: 'upload' | 'read_ok' | 'read_failed' | 'edited' | 'solved'; fail_reason?: string };
}

export interface PhotoDoubtState {
  phase: PhotoDoubtPhase;
  online: boolean;
  /** The app can keep a photo taken offline and send it later (mobile). The machine stores nothing. */
  queueable: boolean;
  /** The upload's Idempotency-Key, one per photo: a retry never reads twice. */
  uploadKey: string | null;
  photoId: string | null;
  sessionId: string | null;
  /** The recognised question, as the student edited it. */
  questionText: string;
  edited: boolean;
  subject: string | null;
  /** AI-18's error: `unreadable` or `rejected` with the reason, or the upload's own refusal code. */
  unreadable: { status: string; reason: string | null } | null;
  /** The answer text so far: `delta` appends, `replace` starts over. */
  answer: string;
  /** [Show full solution] was answered. */
  revealed: boolean;
  chips: readonly unknown[];
  citations: readonly unknown[];
  /** Crisis or refusal (AI-08): the card to show instead of the answer. */
  safety: { kind: string; helplines: readonly Record<string, string>[]; chips: readonly string[] } | null;
  quota: unknown;
  error: { step: 'upload' | 'solve' | 'similar'; code: string } | null;
  block: PhotoDoubtBlock | null;
  /**
   * The solve in flight or waiting for [Try again]. `started`: an event came back, so the server
   * stored this message and would replay its failed reply: a retry gets a new client_message_id.
   */
  pendingSolve: { clientMessageId: string; reveal: boolean; previousAnswer: string; started: boolean } | null;
  /** AI-19 "Concepts used" and [Similar questions] (hidden when `empty`). */
  similar: { status: 'idle' | 'loading' | 'ready' | 'empty' | 'error'; concepts: { id: string; name: Record<string, string>; topicId: string }[]; questionIds: string[] };
  events: PhotoDoubtEvent[];
}

export type PhotoDoubtAction =
  | { type: 'pick' }
  | { type: 'picked'; key: string }
  | { type: 'cancel' }
  | { type: 'use' }
  | { type: 'uploaded'; photo: DoubtPhotoWire }
  | { type: 'edit'; text: string }
  | { type: 'solve'; clientMessageId: string; reveal: boolean }
  | { type: 'stream'; event: DoubtStreamEvent }
  | { type: 'stream_ended' }
  | { type: 'similar_loading' }
  | { type: 'similar_loaded'; similar: DoubtSimilarWire }
  | { type: 'failed'; step: 'upload' | 'solve' | 'similar'; error: unknown }
  /** `clientMessageId`: used for a solve whose last try reached the server (see `pendingSolve.started`). */
  | { type: 'retry'; clientMessageId?: string }
  | { type: 'retake' }
  | { type: 'blocked'; block: PhotoDoubtBlock }
  | { type: 'online'; online: boolean };

export function initialPhotoDoubt(o: { online: boolean; queueable: boolean; block?: PhotoDoubtBlock | null }): PhotoDoubtState {
  return {
    phase: o.block ? 'blocked' : 'idle',
    online: o.online,
    queueable: o.queueable,
    uploadKey: null,
    photoId: null,
    sessionId: null,
    questionText: '',
    edited: false,
    subject: null,
    unreadable: null,
    answer: '',
    revealed: false,
    chips: [],
    citations: [],
    safety: null,
    quota: null,
    error: null,
    block: o.block ?? null,
    pendingSolve: null,
    similar: { status: 'idle', concepts: [], questionIds: [] },
    events: [],
  };
}

function errorInfo(err: unknown): { status: number; code: string; problem: Record<string, unknown> } {
  const o = typeof err === 'object' && err !== null ? (err as Record<string, unknown>) : {};
  const status = typeof o.status === 'number' ? o.status : 0;
  const code = typeof o.code === 'string' ? o.code : status ? `http_${status}` : 'network_error';
  const problem = typeof o.problem === 'object' && o.problem !== null ? (o.problem as Record<string, unknown>) : o;
  return { status, code, problem };
}

const BLOCKS = new Set(['pro_required', 'photo_doubt_not_for_age', 'guardian_consent_required', 'quota_exhausted']);
/** The upload's own refusals of the file: AI-18 error with [Retake]. */
const BAD_PHOTO = new Set(['unsupported_photo', 'photo_too_large', 'empty_photo']);

const step = (s: PhotoDoubtEvent['props']['step'], failReason?: string): PhotoDoubtEvent => ({
  name: 'photo_doubt_step',
  props: { step: s, ...(failReason ? { fail_reason: failReason } : {}) },
});

const fresh = (s: PhotoDoubtState): PhotoDoubtState => ({
  ...initialPhotoDoubt({ online: s.online, queueable: s.queueable }),
  phase: 'picking',
});

export function reducePhotoDoubt(prev: PhotoDoubtState, a: PhotoDoubtAction): PhotoDoubtState {
  const s: PhotoDoubtState = { ...prev, events: [] };
  switch (a.type) {
    case 'pick':
    case 'retake':
      return s.phase === 'blocked' ? s : fresh(s);

    case 'picked':
      return s.phase === 'picking' ? { ...s, phase: 'cropping', uploadKey: a.key } : s;

    case 'cancel':
      if (s.phase === 'picking' || s.phase === 'cropping') return initialPhotoDoubt({ online: s.online, queueable: s.queueable });
      // Stop a solve: back to the question, or to the answer already shown.
      if (s.phase === 'solving' || s.phase === 'streaming') {
        const previous = s.pendingSolve?.previousAnswer ?? '';
        return { ...s, phase: previous ? 'done' : 'confirm', answer: previous, pendingSolve: null };
      }
      return s;

    case 'use':
      if (s.phase !== 'cropping') return s;
      return s.online ? { ...s, phase: 'uploading', events: [step('upload')] } : { ...s, phase: 'offline' };

    case 'uploaded': {
      if (s.phase !== 'uploading') return s;
      const p = a.photo;
      const base = { ...s, photoId: p.id, subject: p.subject ?? null, sessionId: p.session_id ?? null };
      if (p.status === 'read' || p.status === 'solved') {
        return { ...base, phase: 'confirm', questionText: p.question_text ?? '', unreadable: null, events: [step('read_ok')] };
      }
      // Unreadable or rejected (a rejected photo is already deleted): [Retake].
      return { ...base, phase: 'unreadable', unreadable: { status: p.status, reason: p.reason ?? null }, events: [step('read_failed', p.reason ?? p.status)] };
    }

    case 'edit':
      if (s.phase !== 'confirm') return s;
      return { ...s, questionText: a.text, edited: true, events: s.edited ? [] : [step('edited')] };

    case 'solve': {
      const canSolve = (s.phase === 'confirm' && s.questionText.trim() !== '') || (s.phase === 'done' && a.reveal && !s.revealed);
      if (!canSolve || !s.photoId || !s.online) return s;
      return {
        ...s,
        phase: 'solving',
        answer: '',
        safety: null,
        error: null,
        pendingSolve: { clientMessageId: a.clientMessageId, reveal: a.reveal, previousAnswer: s.answer, started: false },
      };
    }

    case 'stream': {
      if (prev.phase !== 'solving' && prev.phase !== 'streaming') return { ...prev, events: [] };
      const e = a.event;
      const s: PhotoDoubtState = { ...prev, events: [], pendingSolve: prev.pendingSolve ? { ...prev.pendingSolve, started: true } : null };
      switch (e.type) {
        case 'session':
          return { ...s, sessionId: e.sessionId };
        case 'delta':
          return { ...s, phase: 'streaming', answer: s.answer + e.text };
        case 'replace':
          return { ...s, phase: 'streaming', answer: e.text };
        case 'safety':
          return e.kind === 'crisis' || e.kind === 'refusal' ? { ...s, safety: { kind: e.kind, helplines: e.helplines, chips: e.chips } } : s;
        case 'chips':
          return { ...s, chips: e.items };
        case 'citations':
          return { ...s, citations: e.items };
        case 'quota':
          return { ...s, quota: e.quota };
        case 'quota_exhausted':
          return { ...s, phase: 'blocked', block: { code: 'quota_exhausted' }, answer: s.pendingSolve?.previousAnswer ?? s.answer, pendingSolve: null };
        case 'error':
          return { ...s, phase: 'error', error: { step: 'solve', code: e.code }, answer: s.pendingSolve?.previousAnswer ?? s.answer };
        case 'done': {
          const status = typeof e.data.status === 'string' ? e.data.status : 'ok';
          if (status === 'crisis' || status === 'refused') {
            const kind = status === 'refused' ? 'refusal' : status;
            return { ...s, phase: 'safety', safety: s.safety?.kind === kind ? s.safety : { kind, helplines: [], chips: [] }, pendingSolve: null };
          }
          if (status !== 'ok') return { ...s, phase: 'error', error: { step: 'solve', code: status }, answer: s.pendingSolve?.previousAnswer ?? s.answer };
          if (s.safety) return { ...s, phase: 'safety', pendingSolve: null };
          return {
            ...s,
            phase: 'done',
            revealed: s.revealed || (s.pendingSolve?.reveal ?? false),
            pendingSolve: null,
            // Similar questions load once, after the first answer.
            similar: s.similar.status === 'idle' ? { ...s.similar, status: 'loading' } : s.similar,
            events: [step('solved')],
          };
        }
      }
      return s;
    }

    case 'stream_ended':
      // The stream closed without `done`: nothing finished, so keep the last answer and offer [Try again].
      if (s.phase !== 'solving' && s.phase !== 'streaming') return s;
      return { ...s, phase: 'error', error: { step: 'solve', code: 'stream_ended' }, answer: s.pendingSolve?.previousAnswer ?? s.answer };

    case 'similar_loading':
      return s.similar.status === 'idle' || s.similar.status === 'error' ? { ...s, similar: { ...s.similar, status: 'loading' } } : s;

    case 'similar_loaded': {
      const concepts = a.similar.concepts.map((c) => ({ id: c.id, name: c.name, topicId: c.topic_id }));
      const empty = concepts.length === 0 && a.similar.question_ids.length === 0;
      return { ...s, similar: { status: empty ? 'empty' : 'ready', concepts, questionIds: [...a.similar.question_ids] } };
    }

    case 'failed': {
      // A late failure for a step that is no longer running (cancelled, already answered) is ignored.
      const running = a.step === 'upload' ? s.phase === 'uploading' : a.step === 'solve' ? s.phase === 'solving' || s.phase === 'streaming' : s.similar.status === 'loading';
      if (!running) return s;
      const { status, code, problem } = errorInfo(a.error);
      if (a.step === 'similar') return { ...s, similar: { ...s.similar, status: 'error' } };
      const restore = a.step === 'solve' ? { answer: s.pendingSolve?.previousAnswer ?? s.answer } : {};
      if (BLOCKS.has(code) || status === 403) {
        const scope = typeof problem.scope === 'string' ? problem.scope : undefined;
        return { ...s, ...restore, phase: 'blocked', block: { code, ...(scope ? { scope } : {}) }, pendingSolve: null };
      }
      if (a.step === 'upload' && BAD_PHOTO.has(code)) {
        return { ...s, phase: 'unreadable', unreadable: { status: 'unreadable', reason: code }, events: [step('read_failed', code)] };
      }
      if (a.step === 'upload' && status === 0 && !s.online) return { ...s, phase: 'offline' };
      return { ...s, ...restore, phase: 'error', error: { step: a.step, code } };
    }

    case 'retry':
      if (s.phase === 'offline') return s.online ? { ...s, phase: 'uploading', events: [step('upload')] } : s;
      if (s.phase !== 'error' || !s.error) return s;
      if (s.error.step === 'upload') return { ...s, phase: 'uploading', error: null };
      if (s.error.step === 'solve' && s.pendingSolve) {
        // The server replays a stored reply for a repeated id, so a try it saw needs a new id.
        const id = s.pendingSolve.started && a.clientMessageId ? a.clientMessageId : s.pendingSolve.clientMessageId;
        return { ...s, phase: 'solving', error: null, answer: '', pendingSolve: { ...s.pendingSolve, clientMessageId: id, started: false } };
      }
      return s;

    case 'blocked':
      return { ...s, phase: 'blocked', block: a.block };

    case 'online':
      return { ...s, online: a.online };
  }
}

export interface PhotoDoubtSessionOptions<P, Sig = unknown> {
  port: PhotoDoubtPort<P, Sig>;
  /** UUIDs for the upload key and each solve's client_message_id. */
  newId: () => string;
  online: boolean;
  /** Mobile: a photo taken offline can wait in the app's queue (the state shows `offline`). */
  queueable: boolean;
  /** `photoDoubtGate(...)`: a block shows instead of AI-16. */
  block?: PhotoDoubtBlock | null;
  exam?: string | null;
  /** The localised "Show full solution" (`tutor_social:AI-19.full_solution`): the message text of a reveal. */
  revealText: string;
  /**
   * Makes the solve stream's abort controller: pass `() => new AbortController()` so `Sig` is the
   * platform's `AbortSignal`. Default: the global `AbortController` when there is one.
   */
  abortController?: () => { signal: Sig; abort(): void };
  onChange?: (s: PhotoDoubtState) => void;
  /** `photo_doubt_step` events (capture and gallery are the app's own). */
  onEvent?: (e: PhotoDoubtEvent) => void;
}

type Controller<Sig> = { signal: Sig; abort(): void };

/**
 * The reducer plus the port. Each method applies an action; the state then says which server call
 * to make, and only one call runs at a time (a second quick call never reuses a key while the first
 * is in flight). `dispose()` when the screen closes: it aborts a running solve stream.
 */
export class PhotoDoubtSession<P, Sig = unknown> {
  private s: PhotoDoubtState;
  private photo: P | null = null;
  private active = false;
  private idle: Promise<void> = Promise.resolve();
  private controller: Controller<Sig> | null = null;
  private disposed = false;

  constructor(private readonly o: PhotoDoubtSessionOptions<P, Sig>) {
    this.s = initialPhotoDoubt(o);
  }

  get state(): PhotoDoubtState {
    return this.s;
  }

  /**
   * The photo the session still holds: picked and not sent yet, waiting offline (the mobile queue
   * stores it), or kept for [Try again]. Null once the server read or refused it.
   */
  get pendingPhoto(): P | null {
    return this.photo;
  }

  pick(): PhotoDoubtState {
    this.photo = null;
    return this.apply({ type: 'pick' });
  }

  /** The camera or gallery returned a prepared photo (AI-17 shows it). */
  picked(photo: P): PhotoDoubtState {
    if (this.s.phase === 'picking') this.photo = photo;
    return this.apply({ type: 'picked', key: this.o.newId() });
  }

  /** Close the camera or crop, or stop a solve that is streaming (its request is aborted). */
  cancel(): PhotoDoubtState {
    this.abort();
    if (this.s.phase === 'picking' || this.s.phase === 'cropping') this.photo = null;
    return this.apply({ type: 'cancel' });
  }

  retake(): PhotoDoubtState {
    this.abort();
    this.photo = null;
    return this.apply({ type: 'retake' });
  }

  edit(text: string): PhotoDoubtState {
    return this.apply({ type: 'edit', text });
  }

  setOnline(online: boolean): PhotoDoubtState {
    return this.apply({ type: 'online', online });
  }

  /** [Use photo]: upload and read, or `offline`. */
  async use(): Promise<PhotoDoubtState> {
    this.apply({ type: 'use' });
    await this.kick();
    return this.s;
  }

  /** [Solve this] (hints first), or [Show full solution] once solved. */
  async solve(reveal = false): Promise<PhotoDoubtState> {
    this.apply({ type: 'solve', clientMessageId: this.o.newId(), reveal });
    await this.kick();
    return this.s;
  }

  /**
   * [Try again]: the upload with the same key (only successes are stored there), or the solve: a
   * new client_message_id when the server saw the last try, else the same one. Also sends an
   * offline photo once `setOnline(true)`.
   */
  async retry(): Promise<PhotoDoubtState> {
    this.apply({ type: 'retry', clientMessageId: this.o.newId() });
    await this.kick();
    return this.s;
  }

  /** AI-19 similar questions (loaded once by itself after the first answer; this retries an error). */
  async loadSimilar(): Promise<PhotoDoubtState> {
    this.apply({ type: 'similar_loading' });
    await this.kick();
    return this.s;
  }

  /** The screen closed: abort the solve stream, forget the photo, ignore late answers. */
  dispose(): void {
    this.disposed = true;
    this.abort();
    this.photo = null;
  }

  private apply(a: PhotoDoubtAction): PhotoDoubtState {
    if (this.disposed) return this.s;
    this.s = reducePhotoDoubt(this.s, a);
    for (const e of this.s.events) this.o.onEvent?.(e);
    this.o.onChange?.(this.s);
    return this.s;
  }

  private abort() {
    this.controller?.abort();
    this.controller = null;
  }

  private newController(): Controller<Sig> | null {
    if (this.o.abortController) return this.o.abortController();
    const Ctor = (globalThis as { AbortController?: new () => { signal: unknown; abort(): void } }).AbortController;
    return Ctor ? (new Ctor() as Controller<Sig>) : null;
  }

  /** Starts the call loop unless it is running; resolves when it is idle. */
  private kick(): Promise<void> {
    if (!this.active) {
      this.active = true;
      this.idle = this.loop();
    }
    return this.idle;
  }

  private async loop(): Promise<void> {
    for (;;) {
      const s = this.s;
      if (this.disposed) break;
      if (s.phase === 'uploading' && this.photo !== null && s.uploadKey) await this.upload(this.photo, s.uploadKey);
      else if (s.phase === 'solving' && s.pendingSolve && s.photoId) await this.stream(s.photoId, s.pendingSolve, s.questionText.trim());
      else if (s.similar.status === 'loading' && s.photoId) await this.fetchSimilar(s.photoId);
      else break;
    }
    // Set with no await after the last check, so a call made now starts a new loop.
    this.active = false;
  }

  private async upload(photo: P, key: string): Promise<void> {
    try {
      this.apply({ type: 'uploaded', photo: await this.o.port.upload(photo, key) });
    } catch (error) {
      this.apply({ type: 'failed', step: 'upload', error });
    }
    // Keep the photo only for [Try again] or the offline queue; a read or refused one is gone.
    if (this.s.phase !== 'error' && this.s.phase !== 'offline') this.photo = null;
  }

  private async stream(photoId: string, pending: NonNullable<PhotoDoubtState['pendingSolve']>, question: string): Promise<void> {
    const body: DoubtSolveWire = {
      client_message_id: pending.clientMessageId,
      input: 'typed',
      text: pending.reveal ? this.o.revealText : question,
      question_text: question,
      reveal: pending.reveal,
      exam: this.o.exam ?? null,
    };
    const controller = this.newController();
    this.controller = controller;
    try {
      for await (const event of this.o.port.solveStream(photoId, body, controller?.signal)) {
        if (this.controller !== controller) break;
        this.apply({ type: 'stream', event });
        if (this.s.phase !== 'solving' && this.s.phase !== 'streaming') break;
      }
      this.apply({ type: 'stream_ended' });
    } catch (error) {
      this.apply({ type: 'failed', step: 'solve', error });
    } finally {
      if (this.controller === controller) this.controller = null;
    }
  }

  private async fetchSimilar(photoId: string): Promise<void> {
    try {
      this.apply({ type: 'similar_loaded', similar: await this.o.port.similar(photoId) });
    } catch (error) {
      this.apply({ type: 'failed', step: 'similar', error });
    }
  }
}
