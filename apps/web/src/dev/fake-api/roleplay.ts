/**
 * FAKE API, AI-21 role play (dev and e2e builds only), shaped like apps/api routes/roleplay.py and
 * docs/contracts/roleplay.md. The script (opening line, goals) is read from the published fixture
 * bundle; the character's replies are labelled fixture text, never study content. Every second counted
 * turn meets the next goal, so a chat ends when every goal is met.
 *
 * Dev and e2e switch: `localStorage["smriti.fake-api.roleplay"]` = "cap" (429 roleplay_daily_cap),
 * "cap_u13" (the same for an under-13), "unavailable" (503 roleplay_unavailable on every turn).
 * Typed text that contains "step out" gets `step_out: true` (the off-topic path). The chat keeps
 * the `locale` it started in; an under-10 learner gets 403 roleplay_not_for_age.
 */
import { http, HttpResponse, type RequestHandler } from "msw";
import type { components } from "@smriti/api-client";
import { FIXTURE_PROFILE } from "./fixtures";
import { computeState, type FakeUser } from "./state";

type S = components["schemas"];

export interface RolePlayFakeContext {
  url: (path: string) => string;
  authed: (request: Request) => FakeUser | null;
  unauthorized: () => Response;
  now: () => number;
  loadContent: (path: string) => Promise<unknown>;
}

interface Chat {
  userId: string;
  chat: S["RoleplayChat"];
  goals: number;
  replies: number;
  seen: Record<string, S["RoleplayTurnOut"]>;
}

const MAX_TURNS = 6;

const problem = (status: number, code: string, extra: Record<string, unknown> = {}) =>
  HttpResponse.json({ type: code, title: code, status, code, ...extra }, { status, headers: { "Content-Type": "application/problem+json" } });

const mode = () => {
  try {
    return globalThis.localStorage?.getItem("smriti.fake-api.roleplay") ?? "";
  } catch {
    return "";
  }
};

const devLocale = (): "en" | "hi" | null => {
  try {
    const l = globalThis.localStorage?.getItem("smriti.pref.locale");
    return l === "hi" || l === "en" ? l : null;
  } catch {
    return null;
  }
};

type Card = { id: string; type: string; opening_line: string; goals: string[]; suggested_replies: string[] };

export function createRolePlayHandlers(ctx: RolePlayFakeContext): RequestHandler[] {
  const { url, authed, unauthorized, now } = ctx;
  const chats = new Map<string, Chat>();
  const iso = () => new Date(now()).toISOString();
  const message = (role: "student" | "character", text: string): S["RoleplayMessage"] => ({ id: crypto.randomUUID(), role, text, created_at: iso() });

  const findCard = async (cardId: string, locale: "en" | "hi"): Promise<Card | null> => {
    const topicId = cardId.split(":")[0] ?? "";
    try {
      const m = (await ctx.loadContent(`manifests/${FIXTURE_PROFILE}.${locale}.json`)) as { topics: Record<string, { bundles: Record<string, { path: string }> }> };
      const path = m.topics[topicId]?.bundles.deep_dive?.path;
      if (!path) return null;
      const b = (await ctx.loadContent(path)) as { cards: Card[] };
      return b.cards.find((c) => c.id === cardId && c.type === "roleplay") ?? null;
    } catch {
      return null;
    }
  };

  const own = (request: Request, id: string) => {
    const u = authed(request);
    const c = chats.get(id);
    return u && c && c.userId === u.id ? c : null;
  };

  const end = (c: Chat, reason: "goals_met" | "turn_cap" | "wrap_up") => {
    c.chat.status = "ended";
    c.chat.end_reason = reason;
    c.chat.summary = {
      found_out: c.chat.goals_met.map((i) => ({ en: `Fixture goal ${i + 1}`, hi: `फ़िक्स्चर लक्ष्य ${i + 1}` })),
      concepts: [{ id: "fx.chapter-a.topic-c.sub-1.concept-1", name: { en: "Fixture concept", hi: "फ़िक्स्चर कॉन्सेप्ट" } }],
    };
  };

  return [
    http.post(url("/v1/roleplay/chats"), async ({ request }) => {
      const u = authed(request);
      if (!u) return unauthorized();
      const body = (await request.json()) as S["RoleplayStart"];
      const open = [...chats.values()].find((c) => c.userId === u.id && c.chat.card_id === body.card_id && c.chat.status === "open");
      if (open) return HttpResponse.json(open.chat satisfies S["RoleplayChat"]);
      // Under-10s (little learners) never get role play (contract "Who can use it").
      if (computeState(u, now()).profile?.age_band === "u10") return problem(403, "roleplay_not_for_age");
      const m = mode();
      if (m === "cap" || m === "cap_u13") {
        const midnight = new Date(now());
        midnight.setHours(24, 0, 0, 0);
        return problem(429, "roleplay_daily_cap", { limit: 2, under_13: m === "cap_u13", resets_at: midnight.toISOString() });
      }
      // The lesson's language for the whole chat; without it, this browser's (the real API: the tutor's).
      const locale: "en" | "hi" = body.locale ?? devLocale() ?? (computeState(u, now()).profile?.locale === "hi" ? "hi" : "en");
      const card = await findCard(body.card_id, locale);
      if (!card) return problem(404, "unknown_card");
      const chat: S["RoleplayChat"] = {
        session_id: crypto.randomUUID(),
        card_id: card.id,
        locale,
        status: "open",
        end_reason: null,
        turns: 0,
        max_turns: MAX_TURNS,
        goals_total: card.goals.length,
        goals_met: [],
        messages: [message("character", card.opening_line)],
        summary: null,
      };
      chats.set(chat.session_id, { userId: u.id, chat, goals: card.goals.length, replies: card.suggested_replies.length, seen: {} });
      return HttpResponse.json(chat, { status: 201 });
    }),

    http.get(url("/v1/roleplay/chats/:id"), ({ request, params }) => {
      const c = own(request, String(params.id));
      return c ? HttpResponse.json(c.chat satisfies S["RoleplayChat"]) : problem(404, "not_found");
    }),

    http.post(url("/v1/roleplay/chats/:id/turns"), async ({ request, params }) => {
      const c = own(request, String(params.id));
      if (!c) return problem(404, "not_found");
      const body = (await request.json()) as S["RoleplayTurnIn"];
      const again = c.seen[body.client_message_id];
      if (again) return HttpResponse.json(again);
      if (c.chat.status === "ended") return problem(409, "roleplay_ended");
      if (mode() === "unavailable") return problem(503, "roleplay_unavailable");
      const text = typeof body.text === "string" ? body.text.trim() : null;
      if (body.reply_index != null && (body.reply_index < 0 || body.reply_index >= c.replies)) return problem(422, "unknown_reply");
      if (body.reply_index == null && !text) return problem(422, "invalid_payload");
      if (text && text.toLowerCase().includes("step out")) {
        const out: S["RoleplayTurnOut"] = { ...c.chat, step_out: true, safety: null, helplines: [], quota: null };
        c.seen[body.client_message_id] = out;
        return HttpResponse.json(out);
      }
      c.chat.messages.push(message("student", text ?? `Fixture reply ${(body.reply_index ?? 0) + 1}`));
      c.chat.turns += 1;
      const next = c.chat.goals_met.length;
      if (c.chat.turns % 2 === 0 && next < c.goals) c.chat.goals_met = [...c.chat.goals_met, next];
      c.chat.messages.push(message("character", `Fixture character answer ${c.chat.turns} (test data)`));
      if (c.chat.goals_met.length >= c.goals && c.goals > 0) end(c, "goals_met");
      else if (c.chat.turns >= MAX_TURNS) end(c, "turn_cap");
      const out: S["RoleplayTurnOut"] = { ...c.chat, messages: [...c.chat.messages], step_out: false, safety: null, helplines: [], quota: null };
      c.seen[body.client_message_id] = out;
      return HttpResponse.json(out);
    }),

    http.post(url("/v1/roleplay/chats/:id/wrap-up"), ({ request, params }) => {
      const c = own(request, String(params.id));
      if (!c) return problem(404, "not_found");
      if (c.chat.status !== "ended") end(c, "wrap_up");
      return HttpResponse.json(c.chat satisfies S["RoleplayChat"]);
    }),
  ];
}
