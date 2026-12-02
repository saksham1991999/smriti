/**
 * FAKE API, AI-16 to AI-19 photo doubts (dev and e2e builds only), shaped like apps/api
 * routes/tutor.py and docs/contracts/photo-doubt.md: the same gate (Pro, not under 13, the
 * guardian's `uploads` scope for minors), the file checks on the first bytes, and the solve as a
 * tutor event stream (`text/event-stream`). Every recognised question and answer is labelled
 * fixture text, never study content.
 *
 * Dev and e2e switches (localStorage):
 * - `smriti.fake-api.photo_doubt` = "unreadable" reads every photo as blurry; "parent_off",
 *   "time_limit" or "consent" refuses the upload with 403 `parent_turned_off`,
 *   `time_limit_reached` or `guardian_consent_required` (gates the device cannot see first).
 * - `smriti.fake-api.flags` = a JSON object of flags merged into `/v1/config` (for example
 *   `{"feature.photo_doubt": true}`, which is off by default until the owner turns it on).
 */
import { http, HttpResponse, type RequestHandler } from "msw";
import type { components } from "@smriti/api-client";
import { FIXTURE_PROFILE, fixtureConfig } from "./fixtures";
import { computeState, type FakeUser } from "./state";

type S = components["schemas"];

export interface PhotoDoubtFakeContext {
  url: (path: string) => string;
  authed: (request: Request) => FakeUser | null;
  unauthorized: () => Response;
  now: () => number;
  loadContent: (path: string) => Promise<unknown>;
  contentBaseUrl: string;
}

const problem = (status: number, code: string, extra: Record<string, unknown> = {}) =>
  HttpResponse.json({ type: code, title: code, status, code, ...extra }, { status, headers: { "Content-Type": "application/problem+json" } });

const local = (key: string): string | null => {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
};

/** The file's real type from its first bytes (JPEG, PNG, WebP), as the server checks it. */
export function sniffImage(b: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP") return "image/webp";
  return null;
}

const frame = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

export function createPhotoDoubtHandlers(ctx: PhotoDoubtFakeContext): RequestHandler[] {
  const { url, authed, unauthorized, now } = ctx;
  const photos = new Map<string, { userId: string; out: S["DoubtPhotoOut"] }>();

  /** The contract's gate, in its order. */
  const gate = (u: FakeUser): Response | null => {
    const band = computeState(u, now()).profile?.age_band ?? "18p";
    const pro = u.entitlement.plan === "pro" && (!u.entitlement.pro_until || Date.parse(u.entitlement.pro_until) > now());
    if (band === "u10" || band === "10_12") return problem(403, "photo_doubt_not_for_age");
    if (!pro) return problem(403, "pro_required", { paywall_trigger: "tutor_tool", paywall_source: "photo_doubt" });
    // The fake's guardian consents never include `uploads` (see index.ts `/v1/guardian/consents`).
    if (band !== "18p") return problem(403, "guardian_consent_required", { scope: "uploads" });
    return null;
  };
  const own = (request: Request, id: string) => {
    const u = authed(request);
    const p = photos.get(id);
    return u && p && p.userId === u.id ? p : null;
  };

  return [
    // Flags switched on for a dev or e2e run; otherwise the shared config answers.
    http.get(url("/v1/config"), () => {
      const raw = local("smriti.fake-api.flags");
      if (!raw) return undefined;
      let flags: Record<string, unknown>;
      try {
        flags = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        return undefined;
      }
      const config = fixtureConfig(ctx.contentBaseUrl, now());
      return HttpResponse.json({ ...config, flags: { ...(config.flags as Record<string, unknown>), ...flags } } satisfies S["ConfigResponse"]);
    }),

    http.post(url("/v1/ai/doubt-photos"), async ({ request }) => {
      const u = authed(request);
      if (!u) return unauthorized();
      const blocked = gate(u);
      if (blocked) return blocked;
      const forced = { parent_off: "parent_turned_off", time_limit: "time_limit_reached", consent: "guardian_consent_required" }[local("smriti.fake-api.photo_doubt") ?? ""];
      if (forced) return problem(403, forced, forced === "guardian_consent_required" ? { scope: "uploads" } : {});
      const bytes = new Uint8Array(await request.arrayBuffer());
      if (bytes.length === 0) return problem(422, "empty_photo");
      if (bytes.length > 4 * 1024 * 1024) return problem(413, "photo_too_large");
      if (!sniffImage(bytes)) return problem(415, "unsupported_photo");
      const id = crypto.randomUUID();
      const unreadable = local("smriti.fake-api.photo_doubt") === "unreadable";
      const out: S["DoubtPhotoOut"] = unreadable
        ? { id, status: "unreadable", reason: "blurry", question_text: null, subject: null, session_id: null, created_at: new Date(now()).toISOString() }
        : { id, status: "read", reason: null, question_text: "Fixture question read from the photo (test data).", subject: "physics", session_id: null, created_at: new Date(now()).toISOString() };
      photos.set(id, { userId: u.id, out });
      return HttpResponse.json(out, { status: 201 });
    }),

    http.get(url("/v1/ai/doubt-photos/:id"), ({ request, params }) => {
      const p = own(request, String(params.id));
      return p ? HttpResponse.json(p.out satisfies S["DoubtPhotoOut"]) : problem(404, "not_found");
    }),

    http.post(url("/v1/ai/doubt-photos/:id/solve"), async ({ request, params }) => {
      const p = own(request, String(params.id));
      if (!p) return problem(404, "not_found");
      if (p.out.status !== "read" && p.out.status !== "solved") return problem(409, "photo_not_read");
      const body = (await request.json()) as S["DoubtSolve"];
      if (body.question_text) p.out.question_text = body.question_text;
      const sessionId = p.out.session_id ?? crypto.randomUUID();
      p.out.session_id = sessionId;
      const words = (body.reveal ? "Fixture full solution (test data): step one, step two, and the fixture answer." : "Fixture hint (test data): look at what the question gives you first.").split(" ");
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          const send = (event: string, data: unknown) => controller.enqueue(encoder.encode(frame(event, data)));
          send("session", { session_id: sessionId, resumed: false });
          for (const [i, w] of words.entries()) {
            send("delta", { text: i === 0 ? w : ` ${w}` });
            await new Promise((r) => setTimeout(r, 40));
          }
          if (!body.reveal) send("chips", { items: ["show_full_solution"] });
          send("done", { message_id: crypto.randomUUID(), user_message_id: crypto.randomUUID(), status: "ok" });
          controller.close();
        },
      });
      return new HttpResponse(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" } });
    }),

    http.get(url("/v1/ai/doubt-photos/:id/similar"), async ({ request, params }) => {
      const p = own(request, String(params.id));
      if (!p) return problem(404, "not_found");
      let ids: string[] = [];
      try {
        const m = (await ctx.loadContent(`manifests/${FIXTURE_PROFILE}.en.json`)) as { topics: Record<string, { bundles: Record<string, { path: string }> }> };
        const path = m.topics["fx.chapter-a.topic-a"]?.bundles.practice?.path;
        if (path) ids = Object.keys(((await ctx.loadContent(path)) as { questions: Record<string, unknown> }).questions).slice(0, 10);
      } catch {
        ids = [];
      }
      const out: S["DoubtSimilarOut"] = {
        photo_id: String(params.id),
        concepts: ids.length ? [{ id: "fx.chapter-a.topic-a.sub-1.concept-1", name: { en: "Fixture concept A1", hi: "फ़िक्स्चर कॉन्सेप्ट A1" }, topic_id: "fx.chapter-a.topic-a" }] : [],
        question_ids: ids,
      };
      return HttpResponse.json(out);
    }),
  ];
}
