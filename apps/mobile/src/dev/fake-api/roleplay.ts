import type { components } from '@smriti/api-client';
import type { HttpResponse } from '@smriti/app-core';

import { ContentRepo } from '../../content/repo';
import { seedPacks } from '../../seed/generated';
import type { FeatureContext, FeatureModule, FeatureRequest } from './features';
import { json } from './http';

type Chat = components['schemas']['RoleplayChat'];
type TurnOut = components['schemas']['RoleplayTurnOut'];
type Card = { id: string; opening_line: string; suggested_replies: string[]; goals: string[] };

const problem = (status: number, code: string, extra: Record<string, unknown> = {}) => json(status, { type: code, title: code, status, code, trace_id: null, ...extra });

/**
 * FAKE API, dev and test only (see ./server.ts): AI-21 role play in the wire shape of
 * docs/contracts/roleplay.md, typed against the generated `RoleplayChat` and `RoleplayTurnOut`.
 * The opening line, replies and goals come from the card in the seed pack, in the `locale` the
 * chat was started in (default English; the whole chat keeps it). Under 10: 403
 * `roleplay_not_for_age`. Character replies are
 * marked "[fake]" like the API's fake model, and every second student turn meets the next goal.
 */
export class RolePlayFake implements FeatureModule {
  readonly chats = new Map<string, Chat & { user: string; seen: Map<string, TurnOut> }>();
  /** Test hook: answer `POST /chats` with 429 `roleplay_daily_cap`. */
  dailyCap: { limit: number; under13: boolean } | null = null;
  /** Test hook: the next turn fails with this status (503 `roleplay_unavailable`), nothing counted. */
  failNextTurn: number | null = null;
  /** Test hook: refuse the next typed reply as input (422), as the server does when its age check says chips only. */
  refuseNextText: 'replies_only' | 'too_long' | null = null;
  /** Test hook: a typed text containing this gets the crisis answer. */
  crisisText = 'fake-crisis';
  maxTurns = 6;
  private readonly repo = new ContentRepo(seedPacks);

  constructor(private readonly ctx: FeatureContext) {}

  /** The card in the chat's language (the seed pack has both). */
  private card(id: string, locale: 'en' | 'hi'): Card | null {
    const topic = id.split(':')[0] ?? '';
    const c = this.repo.load(locale, topic, 'deep_dive')?.bundle.cards.find((x) => x.id === id && x.type === 'roleplay');
    return (c as unknown as Card | undefined) ?? null;
  }

  route(req: FeatureRequest): HttpResponse | null {
    if (req.method !== 'POST' || !req.path.startsWith('/v1/roleplay/chats')) return null;
    const now = new Date(this.ctx.clock()).toISOString();
    if (req.path === '/v1/roleplay/chats') {
      const locale: 'en' | 'hi' = req.body.locale === 'hi' ? 'hi' : 'en';
      const card = this.card(String(req.body.card_id ?? ''), locale);
      if (!card) return problem(404, 'unknown_card');
      if (this.ctx.state(req.user).profile?.age_band === 'u10') return problem(403, 'roleplay_not_for_age');
      if (this.dailyCap) return problem(429, 'roleplay_daily_cap', { limit: this.dailyCap.limit, under_13: this.dailyCap.under13, resets_at: now });
      const open = [...this.chats.values()].find((c) => c.user === req.user.id && c.card_id === card.id && c.status === 'open');
      if (open) return json(200, strip(open));
      const chat = {
        session_id: `00000000-0000-7000-9000-${String(this.chats.size + 1).padStart(12, '0')}`,
        card_id: card.id,
        locale,
        status: 'open' as const,
        end_reason: null,
        turns: 0,
        max_turns: this.maxTurns,
        goals_total: card.goals.length,
        goals_met: [],
        messages: [{ id: 'opening', role: 'character' as const, text: card.opening_line, created_at: now }],
        summary: null,
        user: req.user.id,
        seen: new Map<string, TurnOut>(),
      };
      this.chats.set(chat.session_id, chat);
      return json(200, strip(chat));
    }
    const m = /^\/v1\/roleplay\/chats\/([^/]+)\/(turns|wrap-up)$/.exec(req.path);
    const chat = m ? this.chats.get(m[1]!) : undefined;
    if (!m || !chat || chat.user !== req.user.id) return problem(404, 'not_found');
    // The chat keeps the language it was started in.
    const card = this.card(chat.card_id, chat.locale)!;
    const summary = () => ({ found_out: card.goals.filter((_, i) => chat.goals_met.includes(i)).map((g) => ({ en: g, hi: g })), concepts: [] });
    if (m[2] === 'wrap-up') {
      if (chat.status === 'open') Object.assign(chat, { status: 'ended', end_reason: 'wrap_up', summary: summary() });
      return json(200, strip(chat));
    }
    const id = String(req.body.client_message_id ?? '');
    const again = chat.seen.get(id);
    if (again) return json(200, again);
    if (chat.status === 'ended') return problem(409, 'roleplay_ended');
    if (this.failNextTurn) {
      const status = this.failNextTurn;
      this.failNextTurn = null;
      return problem(status, 'roleplay_unavailable');
    }
    const index = typeof req.body.reply_index === 'number' ? req.body.reply_index : null;
    const text = index !== null ? card.suggested_replies[index] : String(req.body.text ?? '');
    if (text === undefined) return problem(422, 'unknown_reply');
    if (text.length > 500) return problem(422, 'too_long');
    const ageBand = this.ctx.state(req.user).profile?.age_band;
    if (index === null && (ageBand === 'u10' || ageBand === '10_12')) return problem(422, 'replies_only');
    if (index === null && this.refuseNextText) {
      const code = this.refuseNextText;
      this.refuseNextText = null;
      return problem(422, code);
    }
    const crisis = text.includes(this.crisisText);
    chat.turns += 1;
    chat.messages.push({ id: `${id}:s`, role: 'student', text, created_at: now });
    if (!crisis) {
      chat.messages.push({ id: `${id}:c`, role: 'character', text: `[fake] ${text}`, created_at: now });
      if (chat.turns % 2 === 0 && chat.goals_met.length < card.goals.length) chat.goals_met.push(chat.goals_met.length);
      const ended = chat.goals_met.length === card.goals.length ? 'goals_met' : chat.turns >= this.maxTurns ? 'turn_cap' : null;
      if (ended) Object.assign(chat, { status: 'ended', end_reason: ended, summary: summary() });
    }
    const out: TurnOut = {
      ...strip(chat),
      step_out: false,
      safety: crisis ? 'crisis' : null,
      helplines: [],
      quota: { limit: null, remaining: null, used: 0, unlimited: true },
    };
    chat.seen.set(id, out);
    return json(200, out);
  }
}

function strip(c: Chat & { user?: string; seen?: unknown }): Chat {
  const { user: _u, seen: _s, ...chat } = c;
  return { ...chat, messages: [...chat.messages], goals_met: [...chat.goals_met] };
}
