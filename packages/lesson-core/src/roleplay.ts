/**
 * AI-21 role play, hosted in place on the LES-01.16 card (contract `docs/contracts/roleplay.md`,
 * tutor-social §A11, learn §7.9). A pure reducer plus `RolePlaySession`, which calls the host's
 * `RolePlayPort` (api-client on web and mobile). No HTTP here.
 *
 *   ready | offline (before the chat: opening line and reply chips from the bundle, even offline)
 *   ready -> sending (start the chat if needed, then the turn) -> chatting | step_out | crisis | ended
 *         | error ("Couldn't reply.", [Try again] resends the same client_message_id) | blocked
 *   chatting -> sending | wrapping ([Wrap up]) -> ended (summary)
 *   any -> done (`result`: completed, or skipped, which is never a miss)
 *
 * The turn reply is plain JSON (the contract has no stream): `sending` shows the typing dots.
 */
import type { BundleCard } from "@smriti/content-schema";

export type RolePlayCardData = Extract<BundleCard, { type: "roleplay" }>;
export type RolePlayLocale = "en" | "hi";
export type RolePlayEndReason = "goals_met" | "turn_cap" | "wrap_up";
/** How the student answered (analytics `input`). Voice is mic dictation into the text box. */
export type RolePlayInputKind = "chip" | "typed" | "voice";

// ── Wire (snake_case). api-client's `RoleplayChat` and `RoleplayTurnOut` fit these. ──────────

export interface RolePlayMessageWire {
  id: string;
  role: "student" | "character";
  text: string;
  created_at?: string;
}

export interface RolePlaySummaryWire {
  found_out: Record<string, string>[];
  concepts: { id: string; name: Record<string, string> }[];
}

export interface RolePlayChatWire {
  session_id: string;
  card_id: string;
  status: "open" | "ended";
  end_reason?: RolePlayEndReason | null;
  turns: number;
  max_turns: number | null;
  goals_total: number;
  goals_met: number[];
  messages: RolePlayMessageWire[];
  summary?: RolePlaySummaryWire | null;
}

export interface RolePlayQuotaWire {
  limit: number | null;
  remaining: number | null;
  used: number;
  unlimited: boolean;
  resets_at?: string | null;
}

export interface RolePlayTurnWire extends RolePlayChatWire {
  step_out?: boolean;
  safety?: "crisis" | null;
  helplines?: Record<string, unknown>[];
  quota?: RolePlayQuotaWire | null;
}

/** `POST …/turns` body: a tapped suggestion or typed text. */
export type RolePlayTurnInput = { client_message_id: string; reply_index: number } | { client_message_id: string; text: string };

/**
 * What the app implements with api-client. Errors must look like api-client's `ApiError`:
 * `status`, `code`, and `problem` with the extra fields (`limit`, `under_13`, `resets_at`).
 * An error with no `status` counts as a network error.
 */
export interface RolePlayPort {
  /** `POST /v1/roleplay/chats` `{ card_id, locale }`: the open chat for the card, or a new one, in the lesson's language. */
  start(cardId: string, locale: RolePlayLocale): Promise<RolePlayChatWire>;
  /** `POST /v1/roleplay/chats/{session_id}/turns`. */
  turn(sessionId: string, input: RolePlayTurnInput): Promise<RolePlayTurnWire>;
  /** `POST /v1/roleplay/chats/{session_id}/wrap-up` (a no-op on an ended chat). */
  wrapUp(sessionId: string): Promise<RolePlayChatWire>;
}

// ── State ────────────────────────────────────────────────────────────────────────────────

export type RolePlayPhase =
  | "ready"
  | "offline"
  | "sending"
  | "chatting"
  | "step_out"
  | "crisis"
  | "error"
  | "wrapping"
  | "ended"
  | "blocked"
  | "done";

export interface RolePlayLine {
  id: string;
  role: "student" | "character";
  text: string;
}

/**
 * Why the chat cannot start. `code` is the server's: `roleplay_daily_cap` (with `limit`,
 * `under13` to pick the copy, `resetsAt`), `quota_exhausted`, `roleplay_not_for_age`,
 * `exam_in_progress`, `unknown_card`, or the tutor's own 403 code (Parent mode switch).
 */
export interface RolePlayBlock {
  code: string;
  limit?: number | null;
  under13?: boolean;
  resetsAt?: string | null;
}

export interface RolePlayEvent {
  name: "roleplay_started" | "roleplay_turn" | "roleplay_completed" | "roleplay_skipped";
  props: { card_id: string; input: RolePlayInputKind; goals_met: string; turns: string; capped: string };
}

export interface RolePlayState {
  phase: RolePlayPhase;
  cardId: string;
  locale: RolePlayLocale;
  /** Under-13s and little learners: reply chips only, no text field. */
  repliesOnly: boolean;
  online: boolean;
  sessionId: string | null;
  /** The chat so far: the opening line first. Step-out lines are never in it. */
  messages: RolePlayLine[];
  /** The student's turn in flight, or waiting for [Try again]. Show it after `messages`. */
  pending: { clientMessageId: string; text: string; replyIndex: number | null; via: RolePlayInputKind } | null;
  /** Reply chips left to tap (a counted reply is removed). */
  replies: { index: number; text: string }[];
  goals: { text: string; met: boolean }[];
  turns: number;
  maxTurns: number | null;
  endReason: RolePlayEndReason | null;
  summary: { foundOut: string[]; concepts: { id: string; name: string }[] } | null;
  block: RolePlayBlock | null;
  /** The last failure's code ("Couldn't reply."); [Try again] resends `pending`. */
  error: string | null;
  /** A turn the server refused as input: `replies_only`, `unknown_reply` or `too_long`. */
  inputError: string | null;
  /** The crisis card's helplines (AI-08), from the server. */
  helplines: Record<string, unknown>[];
  quota: RolePlayQuotaWire | null;
  /** Mark the card "to revisit" in `lesson_progress`: skipped offline, or at a daily or fair-use cap. */
  revisit: boolean;
  /** Set when the student leaves the card: `completed` -> lesson `next`, `skipped` -> lesson `skip_online`. */
  result: "completed" | "skipped" | null;
  lastInput: RolePlayInputKind | null;
  /** Analytics events from the last action, oldest first. */
  events: RolePlayEvent[];
}

export type RolePlayAction =
  | { type: "send"; clientMessageId: string; replyIndex?: number; text?: string; via?: RolePlayInputKind }
  | { type: "started"; chat: RolePlayChatWire }
  | { type: "replied"; turn: RolePlayTurnWire }
  | { type: "wrapped"; chat: RolePlayChatWire }
  | { type: "failed"; error: unknown }
  | { type: "retry" }
  | { type: "wrap_up" }
  | { type: "back_to_story" }
  | { type: "continue" }
  | { type: "skip" }
  | { type: "online"; online: boolean };

export interface RolePlayInit {
  card: RolePlayCardData;
  locale: RolePlayLocale;
  online: boolean;
  repliesOnly: boolean;
}

export function initialRolePlay(o: RolePlayInit): RolePlayState {
  return {
    phase: o.online ? "ready" : "offline",
    cardId: o.card.id,
    locale: o.locale,
    repliesOnly: o.repliesOnly,
    online: o.online,
    sessionId: null,
    messages: [{ id: "opening", role: "character", text: o.card.opening_line }],
    pending: null,
    replies: o.card.suggested_replies.map((text, index) => ({ index, text })),
    goals: o.card.goals.map((text) => ({ text, met: false })),
    turns: 0,
    maxTurns: null,
    endReason: null,
    summary: null,
    block: null,
    error: null,
    inputError: null,
    helplines: [],
    quota: null,
    revisit: false,
    result: null,
    lastInput: null,
    events: [],
  };
}

const pick = (m: Record<string, string>, locale: RolePlayLocale): string => m[locale] ?? m.en ?? Object.values(m)[0] ?? "";

function withChat(s: RolePlayState, chat: RolePlayChatWire): RolePlayState {
  const met = new Set(chat.goals_met);
  return {
    ...s,
    sessionId: chat.session_id,
    messages: chat.messages.length ? chat.messages.map((m) => ({ id: m.id, role: m.role, text: m.text })) : s.messages,
    goals: s.goals.map((g, i) => ({ ...g, met: g.met || met.has(i) })),
    turns: chat.turns,
    maxTurns: chat.max_turns,
    endReason: chat.end_reason ?? null,
    summary: chat.summary
      ? { foundOut: chat.summary.found_out.map((f) => pick(f, s.locale)), concepts: chat.summary.concepts.map((c) => ({ id: c.id, name: pick(c.name, s.locale) })) }
      : s.summary,
  };
}

function event(s: RolePlayState, name: RolePlayEvent["name"]): RolePlayEvent {
  return {
    name,
    props: {
      card_id: s.cardId,
      input: s.lastInput ?? "chip",
      goals_met: String(s.goals.filter((g) => g.met).length),
      turns: String(s.turns),
      capped: String(s.endReason === "turn_cap"),
    },
  };
}

function errorInfo(err: unknown): { status: number; code: string; problem: Record<string, unknown> } {
  const o = typeof err === "object" && err !== null ? (err as Record<string, unknown>) : {};
  const status = typeof o.status === "number" ? o.status : 0;
  const code = typeof o.code === "string" ? o.code : status ? `http_${status}` : "network_error";
  const problem = typeof o.problem === "object" && o.problem !== null ? (o.problem as Record<string, unknown>) : o;
  return { status, code, problem };
}

const BLOCKING = new Set(["roleplay_daily_cap", "quota_exhausted", "roleplay_not_for_age", "exam_in_progress", "unknown_card"]);
const INPUT_ERRORS = new Set(["replies_only", "unknown_reply", "too_long"]);
/** Caps reset, so the card is worth coming back to. */
const REVISIT_BLOCKS = new Set(["roleplay_daily_cap", "quota_exhausted"]);

function leave(s: RolePlayState, result: "completed" | "skipped", revisit: boolean): RolePlayState {
  const next = { ...s, phase: "done" as const, result, revisit };
  return { ...next, events: [event(next, result === "completed" ? "roleplay_completed" : "roleplay_skipped")] };
}

export function reduceRolePlay(prev: RolePlayState, a: RolePlayAction): RolePlayState {
  const s: RolePlayState = { ...prev, events: [] };
  if (s.phase === "done") return s;
  switch (a.type) {
    case "send": {
      if (s.phase !== "ready" && s.phase !== "chatting") return s;
      let text: string;
      let replyIndex: number | null = null;
      if (a.replyIndex !== undefined) {
        const reply = s.replies.find((r) => r.index === a.replyIndex);
        if (!reply) return { ...s, inputError: "unknown_reply" };
        text = reply.text;
        replyIndex = reply.index;
      } else {
        text = (a.text ?? "").trim();
        if (!text) return s;
        if (s.repliesOnly) return { ...s, inputError: "replies_only" };
      }
      const via = a.via ?? (replyIndex !== null ? "chip" : "typed");
      const next: RolePlayState = {
        ...s,
        phase: "sending",
        pending: { clientMessageId: a.clientMessageId, text, replyIndex, via },
        lastInput: via,
        error: null,
        inputError: null,
      };
      return s.sessionId === null && s.turns === 0 && s.phase === "ready" ? { ...next, events: [event(next, "roleplay_started")] } : next;
    }

    case "started":
      if (s.phase !== "sending") return s;
      // A resumed chat may have ended already (another device): show its summary.
      return a.chat.status === "ended" ? { ...withChat(s, a.chat), phase: "ended", pending: null } : withChat(s, a.chat);

    case "replied": {
      if (s.phase !== "sending" || !s.pending) return s;
      const turn = a.turn;
      const chat = withChat(s, turn);
      if (turn.safety === "crisis") return { ...chat, phase: "crisis", helplines: turn.helplines ?? [], pending: null };
      if (turn.step_out) return { ...chat, phase: "step_out", pending: null };
      // A retried id whose first answer was lost comes back as the chat as it stands: when the turn
      // count did not move (a step-out or crisis the first time), nothing was counted.
      const counted = turn.turns > s.turns;
      const used = counted ? s.pending.replyIndex : null;
      const next: RolePlayState = {
        ...chat,
        phase: turn.status === "ended" ? "ended" : "chatting",
        pending: null,
        quota: turn.quota ?? s.quota,
        replies: used === null ? chat.replies : chat.replies.filter((r) => r.index !== used),
      };
      return counted ? { ...next, events: [event(next, "roleplay_turn")] } : next;
    }

    case "wrapped":
      if (s.phase !== "wrapping") return s;
      return { ...withChat(s, a.chat), phase: "ended", pending: null };

    case "failed": {
      if (s.phase !== "sending" && s.phase !== "wrapping") return s;
      const { status, code, problem } = errorInfo(a.error);
      if (s.phase === "wrapping") return { ...s, phase: "chatting", error: code };
      if (code === "roleplay_ended") return { ...s, phase: "wrapping", pending: null };
      if (INPUT_ERRORS.has(code)) return { ...s, phase: s.sessionId ? "chatting" : "ready", pending: null, inputError: code };
      if (BLOCKING.has(code) || status === 403) {
        const block: RolePlayBlock =
          code === "roleplay_daily_cap"
            ? {
                code,
                limit: typeof problem.limit === "number" ? problem.limit : null,
                under13: problem.under_13 === true,
                resetsAt: typeof problem.resets_at === "string" ? problem.resets_at : null,
              }
            : { code };
        return { ...s, phase: "blocked", pending: null, block };
      }
      // 503 roleplay_unavailable, 5xx, a lost connection: nothing was counted; [Try again].
      return { ...s, phase: "error", error: code };
    }

    case "retry":
      return s.phase === "error" && s.pending ? { ...s, phase: "sending", error: null } : s;

    case "wrap_up":
      return s.phase === "chatting" && s.sessionId ? { ...s, phase: "wrapping", error: null } : s;

    case "back_to_story":
      return s.phase === "step_out" || s.phase === "crisis" ? { ...s, phase: "chatting", helplines: [] } : s;

    case "continue":
      if (s.phase === "ended") return leave(s, "completed", false);
      if (s.phase === "blocked") return leave(s, "skipped", REVISIT_BLOCKS.has(s.block?.code ?? ""));
      if (s.turns >= 1 && (s.phase === "chatting" || s.phase === "step_out" || s.phase === "error")) return leave(s, "completed", false);
      return s;

    case "skip":
      // Skipped online-only cards are never misses (learn §7.9); offline and capped ones get revisited.
      return leave(s, "skipped", s.phase === "offline" || (s.phase === "blocked" && REVISIT_BLOCKS.has(s.block?.code ?? "")));

    case "online": {
      const moved = s.phase === "ready" && !a.online ? "offline" : s.phase === "offline" && a.online ? "ready" : s.phase;
      return { ...s, online: a.online, phase: moved };
    }
  }
}

/** Which controls AI-21 shows now. */
export function rolePlayControls(s: RolePlayState): {
  replies: boolean;
  text: boolean;
  wrapUp: boolean;
  continue: boolean;
  skip: boolean;
  retry: boolean;
  backToStory: boolean;
} {
  const open = s.phase === "ready" || s.phase === "chatting";
  return {
    replies: open,
    text: open && !s.repliesOnly,
    // AI-21: [Wrap up] after 2 exchanges; [Continue] after the first; [Skip] always.
    wrapUp: s.phase === "chatting" && s.turns >= 2,
    continue: s.phase === "ended" || s.phase === "blocked" || (s.turns >= 1 && (s.phase === "chatting" || s.phase === "step_out" || s.phase === "error")),
    skip: s.phase !== "done" && s.phase !== "ended",
    retry: s.phase === "error" && s.pending !== null,
    backToStory: s.phase === "step_out" || s.phase === "crisis",
  };
}

/**
 * What both lesson players pass to their `renderRolePlay` prop on a role-play card (LES-01.16
 * hosts AI-21 in place). The hosted view owns the card body and its actions ([Continue lesson],
 * [Skip]); the player hides its own footer while it shows. Map `RolePlayState.result`:
 * `completed` -> `onComplete`, `skipped` -> `onSkip`.
 */
export interface RolePlaySlotProps {
  card: RolePlayCardData;
  /** The lesson's language. */
  locale: RolePlayLocale;
  online: boolean;
  /** The chat ended, or the student moved on after an exchange: the lesson goes to the next card. */
  onComplete: () => void;
  /** [Skip] or [Skip for now]: the next card. A skipped online-only card is never a miss (learn §7.9). */
  onSkip: () => void;
}

export interface RolePlaySessionOptions extends RolePlayInit {
  port: RolePlayPort;
  /** A UUID for each turn's `client_message_id`. */
  newId: () => string;
  /** Every state change (re-render here). */
  onChange?: (s: RolePlayState) => void;
  /** Analytics events (`roleplay_*`), in order. */
  onEvent?: (e: RolePlayEvent) => void;
}

/**
 * The reducer plus the port: each action that needs the server makes the call and feeds the answer
 * back. One call runs at a time: an action that comes in meanwhile (a connection change, a tap)
 * changes the state at once, and the running loop picks up any call it needs.
 */
export class RolePlaySession {
  private s: RolePlayState;
  private active = false;
  private idle: Promise<void> = Promise.resolve();

  constructor(private readonly o: RolePlaySessionOptions) {
    this.s = initialRolePlay(o);
  }

  get state(): RolePlayState {
    return this.s;
  }

  /** Applies an action, then runs any server call it asks for. Resolves when the chat is idle again. */
  async dispatch(a: RolePlayAction): Promise<RolePlayState> {
    this.apply(a);
    if (!this.active) {
      this.active = true;
      this.idle = this.run();
    }
    await this.idle;
    return this.s;
  }

  send(reply: { replyIndex: number } | { text: string; via?: "typed" | "voice" }): Promise<RolePlayState> {
    return this.dispatch({ type: "send", clientMessageId: this.o.newId(), ...reply });
  }

  private apply(a: RolePlayAction) {
    this.s = reduceRolePlay(this.s, a);
    for (const e of this.s.events) this.o.onEvent?.(e);
    this.o.onChange?.(this.s);
  }

  private async run(): Promise<void> {
    for (;;) {
      const s = this.s;
      try {
        if (s.phase === "sending" && s.pending) {
          if (!s.sessionId) {
            this.apply({ type: "started", chat: await this.o.port.start(s.cardId, s.locale) });
            if (this.s.phase === "sending" && !this.s.sessionId) this.apply({ type: "failed", error: { code: "no_session" } });
            continue;
          }
          const p = s.pending;
          const input: RolePlayTurnInput =
            p.replyIndex !== null ? { client_message_id: p.clientMessageId, reply_index: p.replyIndex } : { client_message_id: p.clientMessageId, text: p.text };
          this.apply({ type: "replied", turn: await this.o.port.turn(s.sessionId, input) });
        } else if (s.phase === "wrapping" && s.sessionId) {
          this.apply({ type: "wrapped", chat: await this.o.port.wrapUp(s.sessionId) });
        } else {
          // No await between this check and here, so a call asked for later starts a new loop.
          this.active = false;
          return;
        }
      } catch (error) {
        this.apply({ type: "failed", error });
      }
    }
  }
}
