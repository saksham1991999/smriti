/**
 * FAKE API (dev and e2e builds only; production builds refuse anything under src/dev/).
 *
 * An MSW handler set that implements the sync contract v1.2 and the dev auth routes, plus the
 * config, content, billing and account routes the web app needs, until apps/api lands. It runs
 * in-process: `createFetch(fakeApi.intercept)` answers matching requests without a network or a
 * service worker; Vitest uses the same handlers. Switching to the real API is VITE_API_BASE_URL
 * (and VITE_FAKE_API unset). Billing here is `FakeBilling`'s server side: it never charges anyone.
 */
import { getResponse, http, HttpResponse, type RequestHandler } from "msw";
import type { SyncEventsRequest, WireEvent } from "@smriti/app-core";
import type { components } from "@smriti/api-client";
import type { Manifest } from "@smriti/content-schema";
import { FIXTURE_EXAMS, fixtureConfig } from "./fixtures";
import { computeState, emptyDb, validateEvent, type FakeDbData, type FakeUser } from "./state";
import { createPhase2Handlers } from "./phase2";
import { createPlanHandlers } from "./plan";
import { createSocialHandlers } from "./social";
import { createRolePlayHandlers } from "./roleplay";
import { createPhotoDoubtHandlers } from "./photodoubt";
import { createChildPayHandlers } from "./childPay";

export interface FakeApiOptions {
  baseUrl: string;
  now?: () => number;
  /** Persist between page loads (localStorage in the browser). */
  load?: () => FakeDbData | null;
  save?: (db: FakeDbData) => void;
  /** Artificial latency in ms (shows loading states in dev). */
  latencyMs?: number;
  /**
   * Reads a published manifest by path (`manifests/<profile>.<locale>.json`) from the fixture
   * content (tools/content-publish/out, served at /c/ in dev and e2e; read from disk in tests).
   */
  loadContent: (path: string) => Promise<unknown>;
  /** Where the fixture content is served (`/c` in the browser); goes out as `content_base_url`. */
  contentBaseUrl: string;
}

export interface FakeApi {
  handlers: RequestHandler[];
  intercept(request: Request): Promise<Response | undefined>;
  db(): FakeDbData;
  reset(): void;
}

const b64url = (s: string) => btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const rid = () => crypto.randomUUID();
/** RFC 7807 problem details, as apps/api returns every error. */
const problem = (status: number, code: string) =>
  HttpResponse.json({ type: code, title: code, status, code }, { status, headers: { "Content-Type": "application/problem+json" } });

function jwt(user: FakeUser, now: number, method: string): string {
  const header = b64url(JSON.stringify({ alg: "none", typ: "JWT", kid: "fake" }));
  const payload = b64url(
    JSON.stringify({
      sub: user.id,
      role: "authenticated",
      aud: "authenticated",
      is_anonymous: user.isAnonymous,
      exp: Math.floor(now / 1000) + 3600,
      iat: Math.floor(now / 1000),
      amr: [{ method, timestamp: Math.floor(now / 1000) }],
    }),
  );
  return `${header}.${payload}.fake-signature`;
}

function subOf(request: Request): string | null {
  const auth = request.headers.get("authorization");
  if (!auth?.startsWith("Bearer ")) return null;
  const part = auth.slice(7).split(".")[1];
  if (!part) return null;
  try {
    const json = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/"))) as { sub?: string; exp?: number };
    return json.sub ?? null;
  } catch {
    return null;
  }
}

export function createFakeApi(opts: FakeApiOptions): FakeApi {
  const now = opts.now ?? Date.now;
  let data: FakeDbData = opts.load?.() ?? emptyDb();
  const save = () => opts.save?.(data);
  const base = opts.baseUrl.replace(/\/$/, "");
  const url = (p: string) => `${base}${p}`;

  const newUser = (anon: boolean, email: string | null, name: string | null): FakeUser => {
    const u: FakeUser = {
      id: rid(),
      isAnonymous: anon,
      email,
      name,
      createdAt: now(),
      deletedAt: null,
      version: 1,
      locale: "en",
      events: [],
      entitlement: { plan: "free", pro_until: null },
      introClaimed: false,
      guardianConsent: false,
    };
    data.users[u.id] = u;
    return u;
  };

  const session = (u: FakeUser, method: string) => {
    const refresh = rid();
    data.refresh[refresh] = u.id;
    save();
    return HttpResponse.json({
      access_token: jwt(u, now(), method),
      token_type: "bearer",
      expires_in: 3600,
      refresh_token: refresh,
      user: { id: u.id, is_anonymous: u.isAnonymous },
    });
  };

  const authed = (request: Request): FakeUser | null => {
    const sub = subOf(request);
    const u = sub ? data.users[sub] : undefined;
    return u && !u.deletedAt ? u : null;
  };
  const unauthorized = () => HttpResponse.json({ code: "unauthorized" }, { status: 401 });
  const byEmail = (email: string) => Object.values(data.users).find((x) => x.email === email && !x.deletedAt);

  const notificationPrefs = (u: FakeUser) => {
    const band = computeState(u, now()).profile?.age_band;
    const minor = band !== "18p";
    const child = band === "u10" || band === "10_12";
    const prefs: components["schemas"]["NotificationPrefs"] = u.notificationPrefs ?? {
      reminder_enabled: true, daily_reminder_at: null, smart_timing: false, streak_saver: false,
      pet_plant_nudges: false, review_due: true, weak_area_alerts: true, daily_challenge: true,
      sleep_review: false, bedtime_review_time: null, focus_timer: true, friends: true,
      exam_alerts: true, news: false, email_reminders: false, quiet_start: child ? "20:00" : minor ? "21:00" : "22:00",
      quiet_end: child ? "08:00" : "07:00", school_hours: minor, focus_until: null, paused: false,
      adult_only: ["smart_timing", "streak_saver", "pet_plant_nudges", "sleep_review", "news"],
    };
    if (minor) return { ...prefs, smart_timing: false, streak_saver: false, pet_plant_nudges: false, sleep_review: false, news: false, school_hours: true };
    return prefs;
  };

  const handlers: RequestHandler[] = [
    ...createPhase2Handlers({ url, authed, unauthorized, now, loadContent: opts.loadContent, users: () => data.users }),
    ...createPlanHandlers({ url, authed, unauthorized, now, loadContent: opts.loadContent }),
    ...createSocialHandlers({ url, authed, unauthorized, now, loadContent: opts.loadContent, users: () => data.users }),
    ...createRolePlayHandlers({ url, authed, unauthorized, now, loadContent: opts.loadContent }),
    ...createPhotoDoubtHandlers({ url, authed, unauthorized, now, loadContent: opts.loadContent, contentBaseUrl: opts.contentBaseUrl }),
    ...createChildPayHandlers({ url, now, db: () => data, save, problem }),
    http.get(url("/v1/notification-prefs"), ({ request }) => {
      const user = authed(request);
      return user ? HttpResponse.json(notificationPrefs(user)) : unauthorized();
    }),
    http.patch(url("/v1/notification-prefs"), async ({ request }) => {
      const user = authed(request);
      if (!user) return unauthorized();
      const patch = await request.json() as components["schemas"]["NotificationPrefsPatch"];
      const current = notificationPrefs(user);
      const minor = computeState(user, now()).profile?.age_band !== "18p";
      if (minor && (current.adult_only.some((key) => patch[key as keyof typeof patch] === true) || patch.school_hours === false)) return problem(403, "not_allowed_for_minors");
      user.notificationPrefs = { ...current, ...patch } as components["schemas"]["NotificationPrefs"];
      save();
      return HttpResponse.json(notificationPrefs(user));
    }),
    // ── Dev auth (sync contract "Dev auth") ──────────────────────────────────
    http.post(url("/v1/dev/auth/anonymous"), () => session(newUser(true, null, null), "anonymous")),
    http.post(url("/v1/dev/auth/google"), async ({ request }) => {
      const body = (await request.json()) as { email?: string; name?: string; link?: boolean };
      const email = (body.email ?? "").trim().toLowerCase();
      if (!email.includes("@")) return HttpResponse.json({ code: "invalid_email" }, { status: 422 });
      const owner = byEmail(email);
      const current = authed(request);
      // Like the real API: only `link: true` links the guest; otherwise it is a plain sign-in.
      if (body.link) {
        if (!current) return unauthorized();
        if (!current.isAnonymous) return HttpResponse.json({ code: "not_a_guest" }, { status: 409 });
        // Link: the identity already belongs to another account → identity_already_exists.
        if (owner && owner.id !== current.id) return HttpResponse.json({ code: "identity_already_exists" }, { status: 409 });
        current.isAnonymous = false;
        current.email = email;
        current.name = body.name ?? current.name;
        current.version += 1;
        return session(current, "oauth");
      }
      return session(owner ?? newUser(false, email, body.name ?? null), "oauth");
    }),
    http.post(url("/v1/dev/auth/refresh"), async ({ request }) => {
      const body = (await request.json()) as { refresh_token?: string };
      const u = body.refresh_token ? data.users[data.refresh[body.refresh_token] ?? ""] : undefined;
      if (!u || u.deletedAt) return unauthorized();
      return session(u, "refresh");
    }),

    // ── Sync contract v1.2 ───────────────────────────────────────────────────
    http.post(url("/v1/sync/events"), async ({ request }) => {
      const u = authed(request);
      if (!u) return unauthorized();
      const body = (await request.json()) as SyncEventsRequest;
      if (!Array.isArray(body.events) || body.events.length > 200) return HttpResponse.json({ code: "invalid_envelope" }, { status: 422 });
      const accepted: string[] = [];
      const rejected: { event_id: string; code: string }[] = [];
      const seen = new Set(u.events.map((e) => e.event_id));
      for (const e of body.events as WireEvent[]) {
        const code = validateEvent(e);
        if (code) rejected.push({ event_id: e.event_id, code });
        else {
          if (!seen.has(e.event_id)) u.events.push(e);
          seen.add(e.event_id);
          accepted.push(e.event_id);
        }
      }
      if (accepted.length) u.version += 1;
      save();
      return HttpResponse.json({ accepted, rejected, state_version: u.version });
    }),
    http.get(url("/v1/sync/state"), async ({ request }) => {
      const u = authed(request);
      if (!u) return unauthorized();
      const profile = computeState(u, now()).profile?.exam_profile_ids[0] ?? "fx-exam-2027";
      let manifest;
      try { manifest = await opts.loadContent(`manifests/${profile}.${u.locale}.json`); } catch { manifest = undefined; }
      return HttpResponse.json(computeState(u, now(), manifest as Manifest | undefined));
    }),

    // ── Config and content (published fixture manifests) ──────────────────────
    http.get(url("/v1/config"), () => HttpResponse.json(fixtureConfig(opts.contentBaseUrl, now()))),
    http.get(url("/v1/catalog/exams"), () => HttpResponse.json(FIXTURE_EXAMS)),
    // Shaped like apps/api's ManifestResponse: the manifest inlined, files under base_url.
    http.get(url("/v1/content/manifest"), async ({ request }) => {
      const q = new URL(request.url).searchParams;
      const exam = q.get("exam") ?? "";
      const locale = q.get("locale") === "hi" ? "hi" : "en";
      if (!FIXTURE_EXAMS.some((e) => e.profiles.some((p) => p.id === exam))) return problem(404, "exam_not_found");
      let manifest: Record<string, unknown>;
      try {
        manifest = (await opts.loadContent(`manifests/${exam}.${locale}.json`)) as Record<string, unknown>;
      } catch {
        return problem(404, "manifest_not_published");
      }
      const base = opts.contentBaseUrl.replace(/\/+$/, "");
      return HttpResponse.json({
        exam_profile_id: exam,
        locale,
        version: typeof manifest.version === "number" ? manifest.version : null,
        hash: null,
        url: `${base}/manifests/${exam}.${locale}.json`,
        base_url: base,
        bundle_url_template: `${base}/bundles/{hash}.json`,
        patch_url_template: `${base}/patches/{from_hash}-{to_hash}.json`,
        free_rotating_chapters: [],
        manifest,
      });
    }),

    // ── Billing (FakeBilling's server side; never charges) ───────────────────
    http.get(url("/v1/billing/intro-eligibility"), ({ request }) => {
      const u = authed(request);
      if (!u) return unauthorized();
      return HttpResponse.json({ eligible: !u.introClaimed, intro_price_paise: 100, price_paise: 9900, currency: "INR" });
    }),
    http.post(url("/v1/billing/checkout"), ({ request }) => {
      const u = authed(request);
      if (!u) return unauthorized();
      if (u.isAnonymous) return HttpResponse.json({ code: "sign_in_required" }, { status: 403 });
      const intro = !u.introClaimed;
      const id = rid();
      data.checkouts[id] = { userId: u.id, intro, amount: intro ? 100 : 9900 };
      save();
      return HttpResponse.json({ checkout_id: id, amount_paise: intro ? 100 : 9900, intro, provider: "fake" });
    }),
    http.post(url("/v1/billing/fake/complete"), async ({ request }) => {
      const u = authed(request);
      if (!u) return unauthorized();
      const body = (await request.json()) as { checkout_id?: string; outcome?: "success" | "failure" };
      const co = body.checkout_id ? data.checkouts[body.checkout_id] : undefined;
      if (!co || co.userId !== u.id) return HttpResponse.json({ code: "not_found" }, { status: 404 });
      if (body.outcome === "failure") return HttpResponse.json({ status: "failed" });
      const until = now() + 30 * 86_400_000;
      u.entitlement = { plan: "pro", pro_until: new Date(until).toISOString(), status: "active", is_intro: co.intro, source: "razorpay", cancel_at_period_end: false };
      if (co.intro) u.introClaimed = true;
      u.version += 1;
      delete data.checkouts[body.checkout_id ?? ""];
      save();
      return HttpResponse.json({ status: "active", entitlement: u.entitlement, state_version: u.version });
    }),
    // PAY-03 [Send to my parent]: a 48 h PAY-17 link for a 13 to 17 year old (routes/billing.py); childPay.ts serves the parent's page.
    http.post(url("/v1/billing/child-payment-links"), ({ request }) => {
      const u = authed(request);
      if (!u) return unauthorized();
      if (computeState(u, now()).profile?.age_band !== "13_17") return problem(403, "child_link_not_for_age");
      if (u.entitlement.plan === "pro") return problem(409, "already_pro");
      const token = `${rid()}${rid()}`;
      // One open link at a time, as the API: a new one cancels the old.
      for (const l of Object.values(data.payLinks ?? {})) if (l.userId === u.id && l.status === "open") l.status = "cancelled";
      (data.payLinks ??= {})[token] = { userId: u.id, expiresAt: now() + 48 * 3_600_000, status: "open" };
      save();
      const out: components["schemas"]["ChildPayLinkCreated"] = { id: crypto.randomUUID(), token, url: `${location.origin}/pay/child/${token}`, plan: "monthly", expires_at: new Date(now() + 48 * 3_600_000).toISOString() };
      return HttpResponse.json(out, { status: 201 });
    }),
    http.post(url("/v1/billing/cancel"), ({ request }) => {
      const u = authed(request);
      if (!u) return unauthorized();
      u.entitlement = { ...u.entitlement, cancel_at_period_end: true };
      u.version += 1;
      save();
      return HttpResponse.json({ entitlement: u.entitlement });
    }),

    // ── Account: link, merge, deletion (shaped like apps/api routes/accounts.py) ─
    http.post(url("/v1/auth/linked"), ({ request }) => {
      const u = authed(request);
      if (!u || u.isAnonymous) return problem(403, "sign_in_required");
      const st = computeState(u, now());
      return HttpResponse.json({ profile: st.profile, consent_needed: false, show_shared_phone_check: false });
    }),
    http.post(url("/v1/account/merge-intents"), async ({ request }) => {
      const u = authed(request);
      if (!u) return unauthorized();
      if (!u.isAnonymous) return problem(409, "not_a_guest");
      const token = `${rid()}${rid()}`.replace(/-/g, "");
      const body = (await request.json()) as { has_unsent_events?: boolean };
      data.mergeIntents[token] = { guestId: u.id, email: "", deviceId: request.headers.get("X-Device-Id") ?? "", unsent: body.has_unsent_events === true };
      save();
      return HttpResponse.json({ merge_intent: token, expires_at: new Date(now() + 600_000).toISOString() });
    }),
    http.post(url("/v1/account/merges"), async ({ request }) => {
      const u = authed(request);
      if (!u || u.isAnonymous) return problem(403, "sign_in_required");
      const body = (await request.json()) as { merge_intent?: string; include_progress?: boolean };
      const intent = body.merge_intent ? data.mergeIntents[body.merge_intent] : undefined;
      const key = request.headers.get("Idempotency-Key") ?? "";
      const device = request.headers.get("X-Device-Id") ?? "";
      if (intent?.deviceId && intent.deviceId !== device) return problem(403, "merge_device_mismatch");
      if (intent?.mergeId) {
        if (!key || intent.key !== key || intent.targetId !== u.id) return problem(410, "merge_intent_invalid");
        if (intent.include !== (body.include_progress !== false)) return problem(422, "idempotency_key_reused");
        return HttpResponse.json({ merge_id: intent.mergeId, status: "queued" }, { status: 202 });
      }
      const guest = intent ? data.users[intent.guestId] : undefined;
      if (!intent || !guest) return problem(409, "merge_intent_invalid");
      if (guest.id === u.id) return problem(409, "same_account");
      if (intent.unsent && body.include_progress !== false) return problem(409, "merge_unsent_events");
      // Union of events (event ids keep it idempotent). The account keeps its own pet and profile.
      if (body.include_progress !== false) {
        const have = new Set(u.events.map((e) => e.event_id));
        const keepTypes = new Set(["pet_named", "onboarding_answer"]);
        const accountHasPet = u.events.some((e) => e.type === "pet_named");
        for (const e of guest.events) {
          if (have.has(e.event_id)) continue;
          if (accountHasPet && keepTypes.has(e.type)) continue;
          u.events.push(e);
        }
        u.events.sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
      }
      u.version += 1;
      guest.deletedAt = now();
      const mergeId = rid();
      Object.assign(intent, { mergeId, key, targetId: u.id, include: body.include_progress !== false });
      data.merges = { ...(data.merges ?? {}), [mergeId]: { userId: u.id, at: now(), include: body.include_progress !== false } };
      save();
      return HttpResponse.json({ merge_id: mergeId, status: "queued" }, { status: 202 });
    }),
    http.get(url("/v1/account/merges/:id"), ({ request, params }) => {
      const u = authed(request);
      if (!u) return unauthorized();
      const m = data.merges?.[String(params.id)];
      if (!m || m.userId !== u.id) return problem(404, "not_found");
      const at = new Date(m.at).toISOString();
      return HttpResponse.json({ merge_id: params.id, status: "done", include_progress: m.include, attempts: 1, failure_code: null, stats: null, created_at: at, finished_at: at });
    }),
    http.delete(url("/v1/account"), ({ request }) => {
      const u = authed(request);
      if (!u) return unauthorized();
      if (!u.isAnonymous) return problem(409, "not_a_guest");
      u.deletedAt = now();
      save();
      return new HttpResponse(null, { status: 204 });
    }),
    http.post(url("/v1/account/deletion"), ({ request }) => {
      const u = authed(request);
      if (!u || u.isAnonymous) return problem(403, "sign_in_required");
      u.deletedAt = now();
      save();
      return HttpResponse.json({ scheduled_for: new Date(now() + 7 * 86_400_000).toISOString() }, { status: 202 });
    }),

    http.post(url("/v1/guardian/consents"), async ({ request }) => {
      const u = authed(request);
      if (!u) return unauthorized();
      const body = (await request.json()) as { guardian_email?: string; declared_adult?: boolean };
      if (!body.declared_adult || !body.guardian_email?.includes("@")) return HttpResponse.json({ code: "invalid_payload" }, { status: 422 });
      u.guardianConsent = true;
      save();
      return HttpResponse.json({ status: "recorded", scopes: ["account", "social"] });
    }),
  ];

  return {
    handlers,
    async intercept(request) {
      if (!request.url.startsWith(base)) return undefined;
      if (opts.latencyMs) await new Promise((r) => setTimeout(r, opts.latencyMs));
      const res = await getResponse(handlers, request);
      return res ?? HttpResponse.json({ code: "not_found" }, { status: 404 });
    },
    db: () => data,
    reset() {
      data = emptyDb();
      save();
    },
  };
}

const STORE_KEY = "smriti.fake-api.v1";

/** The browser instance: persisted in localStorage so a reload keeps the fake server's data. */
export function createBrowserFakeApi(baseUrl: string, contentBaseUrl: string): FakeApi {
  return createFakeApi({
    baseUrl,
    latencyMs: 120,
    contentBaseUrl,
    loadContent: async (path) => {
      const res = await fetch(new URL(path, new URL(contentBaseUrl, location.origin)));
      if (!res.ok) throw new Error(`content ${res.status}`);
      return res.json();
    },
    load: () => {
      try {
        const raw = localStorage.getItem(STORE_KEY);
        return raw ? (JSON.parse(raw) as FakeDbData) : null;
      } catch {
        return null;
      }
    },
    save: (db) => {
      try {
        localStorage.setItem(STORE_KEY, JSON.stringify(db));
      } catch {
        /* storage full or blocked: keep in memory */
      }
    },
  });
}
