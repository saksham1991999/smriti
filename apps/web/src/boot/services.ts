/**
 * The app's service graph, built once at boot: env and variant, storage (Dexie), the outbox and
 * sync client, auth, the shared app store, analytics, the API helper and billing. Screens reach it
 * through `useServices()`. Nothing here renders.
 */
import {
  AuthError,
  DevAuthClient,
  Outbox,
  SoftPromptBudget,
  SrsScheduler,
  SyncClient,
  UUID_RE,
  createAppStore,
  createIdGenerator,
  createPlanStore,
  hydrateAppStore,
  localDate,
  planHttpApi,
  realScheduler,
  silentLogger,
  type AppStore,
  type AuthClient,
  type AuthSession,
  type Fetch,
  type Logger,
  type NewOutboxRow,
  type PlanStore,
  type StorageTables,
  type SyncEventPayloads,
  type SyncEventType,
} from "@smriti/app-core";
import {
  AnalyticsClient,
  MemoryTransport,
  audienceFromAgeBand,
  httpTransport,
  type Transport,
} from "@smriti/analytics";
import {
  createFlags,
  getVariant,
  parseClientEnv,
  type ClientEnv,
  type Flags,
  type Variant,
} from "@smriti/config";
import { DexieStorage } from "../platform/dexieStorage";
import { LazySupabaseAuthClient } from "../platform/lazyAuth";
import {
  BrowserNetwork,
  LocalStorageKeyValueStore,
  createFetch,
  deviceId,
  prefs,
  timeZone,
  requestFetch,
  withDevLinkFlag,
  type RequestInterceptor,
} from "../platform/web";
import { createApi, type Api } from "../lib/api";
import { createApiClient, unwrap, type ApiClient, type Schemas } from "@smriti/api-client";
import { createBillingProvider, type BillingProvider } from "../lib/billing";
import { contentBase } from "../lib/content";
import { createWebMergeAccount, type WebMergeAccount } from "../lib/mergeAccount";
import { localPlanInput, watchPlanDay } from "../lib/plan";

export interface Services {
  env: ClientEnv;
  variant: Variant;
  deviceId: string;
  flags: Flags;
  storage: DexieStorage;
  kv: LocalStorageKeyValueStore;
  outbox: Outbox;
  sync: SyncClient;
  auth: AuthClient;
  merge: WebMergeAccount;
  store: AppStore;
  /** Today's plan (HOME-02, HOME-03): the server's, else the device's (app-core planService). */
  planStore: PlanStore;
  analytics: AnalyticsClient;
  analyticsTransport: Transport;
  /** Our small REST helper (billing and account routes not in the OpenAPI document yet). */
  api: Api;
  /** The generated, typed client for apps/api (config, catalog, manifest, me). */
  client: ApiClient;
  fetch: Fetch;
  srs: SrsScheduler;
  /** UUIDv7 ids (sessions, events). */
  newId: () => string;
  softPrompt: SoftPromptBudget;
  billing: BillingProvider;
  logger: Logger;
  fakeApi: boolean;
  /** The fake API's request hook (dev and e2e), for clients built later (the guardian session). */
  interceptor?: RequestInterceptor;
  /** Where bundles and manifests are served: `{CDN_BASE_URL}/c/` (same origin /c/ in dev and e2e). */
  contentBaseUrl: string;
  /** Replaces the flags with the server's map from `GET /v1/config`. */
  applyServerFlags(map: Record<string, unknown> | undefined): void;
  /** Appends ready-made envelopes (lesson-core sessions) plus optional local rows in one transaction. */
  recordEnvelopes(
    events: readonly NewOutboxRow[],
    local?: (tx: StorageTables) => Promise<void>,
  ): Promise<void>;
  /** Writes an event (and optional local rows) in one transaction, then schedules a flush. */
  record<T extends SyncEventType>(
    type: T,
    payload: SyncEventPayloads[T],
    local?: (tx: StorageTables) => Promise<void>,
  ): Promise<void>;
  /** Makes sure there is a guest or signed-in session; never blocks the UI on failure. */
  ensureSession(): Promise<void>;
  prepareLinkFinalisation(userId: string): Promise<void>;
  finalisePendingLink(session: AuthSession): Promise<Schemas["LinkedResponse"] | null>;
  pendingConsentUser(): Promise<string | null>;
  acknowledgeConsentPrompt(userId: string): Promise<void>;
  /** Pull the full server state into storage and the store. */
  refreshState(full?: boolean): Promise<void>;
}

/** Console logger that only ever receives codes and counts (AGENTS.md rule 6). */
const devLogger: Logger = {
  debug: () => {},
  warn: (m, f) => console.warn(`[smriti] ${m}`, f ?? ""),
  error: (m, f) => console.error(`[smriti] ${m}`, f ?? ""),
};

interface TurnstileApi {
  render(
    el: HTMLElement,
    o: {
      sitekey: string;
      action: string;
      appearance: "interaction-only";
      callback: (token: string) => void;
      "error-callback": () => boolean;
      "timeout-callback": () => void;
    },
  ): string | undefined;
  remove(widgetId: string): void;
}
let turnstileScript: Promise<TurnstileApi> | null = null;

/** Cloudflare Turnstile's script, loaded once and only when VITE_TURNSTILE_SITE_KEY is set. */
function loadTurnstile(): Promise<TurnstileApi> {
  turnstileScript ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    const fail = () => {
      script.remove();
      turnstileScript = null;
      reject(new AuthError("network", "captcha unavailable"));
    };
    script.onerror = fail;
    script.onload = () => {
      const api = (window as Window & { turnstile?: TurnstileApi }).turnstile;
      if (api) resolve(api);
      else fail();
    };
    document.head.appendChild(script);
  });
  return turnstileScript;
}

/**
 * A Turnstile token for the guest sign-in (Supabase captcha, DEPLOY.md §3.6). The widget stays
 * hidden unless Cloudflare needs a tap; then it shows at the bottom of the page.
 */
async function captchaToken(siteKey: string): Promise<string> {
  const box = document.createElement("div");
  // Above the tab bar on phones, where the toasts sit (RootLayout).
  box.className = "fixed inset-x-0 bottom-[96px] z-50 flex justify-center px-4 md:bottom-6";
  document.body.appendChild(box);
  let widget: string | undefined;
  let api: TurnstileApi | undefined;
  try {
    api = await loadTurnstile();
    const turnstile = api;
    return await new Promise<string>((resolve, reject) => {
      const fail = () => reject(new AuthError("unknown", "captcha failed"));
      const timer = setTimeout(fail, 120_000);
      widget = turnstile.render(box, {
        sitekey: siteKey,
        action: "guest_sign_in",
        appearance: "interaction-only",
        callback: (token) => {
          clearTimeout(timer);
          resolve(token);
        },
        "error-callback": () => {
          clearTimeout(timer);
          fail();
          return true;
        },
        "timeout-callback": () => {
          clearTimeout(timer);
          fail();
        },
      });
    });
  } finally {
    if (api && widget) api.remove(widget);
    box.remove();
  }
}

export interface CreateServicesOptions {
  interceptor?: RequestInterceptor;
  rawEnv?: Record<string, string | undefined>;
  /** Local database name (tests use one per case). */
  dbName?: string;
}

export async function createServices(opts: CreateServicesOptions = {}): Promise<Services> {
  const env = parseClientEnv(
    opts.rawEnv ?? (import.meta.env as unknown as Record<string, string | undefined>),
  );
  const variant = getVariant(env.APP_VARIANT);
  let flags = createFlags();
  const kv = new LocalStorageKeyValueStore();
  const storage = new DexieStorage(opts.dbName ?? "smriti-local");
  const installId = await storage.transaction(async (tx) => {
    const saved = await tx.session_state.get("device.id");
    const candidate = typeof saved?.data === "string" ? saved.data : deviceId();
    const id = UUID_RE.test(candidate) ? candidate : crypto.randomUUID();
    await tx.session_state.put({ key: "device.id", data: id, updated_at: new Date().toISOString() });
    return id;
  });
  const fetchImpl = createFetch(opts.interceptor);
  const network = new BrowserNetwork();
  const clock = () => Date.now();
  const logger = env.APP_ENV === "production" ? silentLogger : devLogger;
  const store = createAppStore();
  const outbox = new Outbox({ crypto: globalThis.crypto, clock, timeZone });

  let auth: AuthClient;
  if (env.AUTH_MODE === "supabase" && env.SUPABASE_URL && env.SUPABASE_ANON_KEY) {
    auth = new LazySupabaseAuthClient({
      url: env.SUPABASE_URL,
      anonKey: env.SUPABASE_ANON_KEY,
      storage: kv,
      storageKey: "smriti-web-auth",
      detectSessionInUrl: true,
    });
  } else {
    auth = new DevAuthClient({
      baseUrl: env.API_BASE_URL,
      fetch: withDevLinkFlag(fetchImpl),
      store: kv,
      clock,
    });
  }

  const sync = new SyncClient({
    storage,
    fetch: fetchImpl,
    baseUrl: env.API_BASE_URL,
    network,
    tokens: {
      getAccessToken: () => auth.getAccessToken(),
      refresh: async () => (await auth.refreshSession())?.accessToken ?? null,
    },
    deviceId: installId,
    variant: variant.id,
    scheduler: realScheduler,
    clock,
    logger,
    headers: () => ({ "X-Platform": "web" }),
    onStateApplied: (state) => store.getState().applyServerState(state, new Date().toISOString()),
  });
  sync.onStatus((s) => store.getState().setSyncStatus(s));

  const api = createApi({
    baseUrl: env.API_BASE_URL,
    fetch: fetchImpl,
    token: () => auth.getAccessToken(),
    variant: variant.id,
  });
  const client = createApiClient({
    baseUrl: env.API_BASE_URL,
    getAccessToken: () => auth.getAccessToken(),
    appVariant: variant.id,
    deviceId: installId,
    platform: "web",
    fetch: requestFetch(opts.interceptor),
  });

  // Events go to the ingest endpoint when one is configured (VITE_ANALYTICS_URL), else stay in memory.
  const analyticsTransport: Transport = env.ANALYTICS_URL
    ? httpTransport({
        url: env.ANALYTICS_URL,
        fetch: async (url, init) => {
          const r = await fetchImpl(url, init);
          return { ok: r.ok, status: r.status };
        },
        headers: () => ({ "X-App-Variant": variant.id, "X-Platform": "web" }),
      })
    : new MemoryTransport();
  const newId = createIdGenerator(globalThis.crypto, clock);
  const pendingLinkKey = "auth.pending-link.v1";
  const pendingConsentKey = "auth.pending-consent.v1";
  let finalisation: Promise<Schemas["LinkedResponse"] | null> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  const finalisePendingLink = (session: AuthSession): Promise<Schemas["LinkedResponse"] | null> => {
    if (finalisation) return finalisation;
    const task = (async () => {
      try {
        const raw = await kv.get(pendingLinkKey);
        if (!raw || session.user.isAnonymous || !network.isOnline()) return null;
        const pending = JSON.parse(raw) as { userId?: string; key?: string };
        if (pending.userId !== session.user.id || !pending.key) return null;
        const capturedClient = createApiClient({
          baseUrl: env.API_BASE_URL, getAccessToken: async () => session.accessToken,
          appVariant: variant.id, deviceId: installId, platform: "web", fetch: requestFetch(opts.interceptor),
        });
        const result = await unwrap(capturedClient.POST("/v1/auth/linked", { body: {}, params: { header: { "Idempotency-Key": pending.key } } }));
        if (result.consent_needed && await kv.get(pendingLinkKey) === raw) {
          await kv.set(pendingConsentKey, session.user.id);
          if (await kv.get(pendingLinkKey) === raw) window.dispatchEvent(new Event("smriti:guardian-consent-needed"));
          else if (await kv.get(pendingConsentKey) === session.user.id) await kv.delete(pendingConsentKey);
        }
        if (await kv.get(pendingLinkKey) === raw) await kv.delete(pendingLinkKey);
        return result;
      } catch {
        logger.warn("auth.linked_finalise_failed", { code: "linked" });
        if (!retryTimer) retryTimer = setTimeout(() => {
          retryTimer = null;
          void auth.getSession().then((current) => current && finalisePendingLink(current)).catch(() => undefined);
        }, 30_000);
        return null;
      }
    })();
    finalisation = task.finally(() => { finalisation = null; });
    return finalisation;
  };
  const analytics = new AnalyticsClient({
    transport: analyticsTransport,
    clock,
    newId,
    policy: () => {
      const s = store.getState();
      return {
        audience: audienceFromAgeBand(s.profile?.age_band ?? null),
        productAnalyticsOptIn: prefs.get("analytics_opt_in") !== "0",
        deferUntilConsent: flags.get("minor.defer_sync_until_consent"),
        guardianConsent: false,
      };
    },
    context: () => {
      const s = store.getState();
      return {
        exam_profile: s.profile?.exam_profile_ids[0] ?? null,
        platform: "web",
        app_variant: variant.id,
        locale: s.profile?.locale ?? "en",
        is_guest: s.session.isGuest,
        tier: s.entitlement?.plan === "pro" ? "pro" : "free",
      };
    },
  });

  const planStore = createPlanStore({
    api: planHttpApi({
      fetch: fetchImpl,
      baseUrl: env.API_BASE_URL,
      tokens: { getAccessToken: () => auth.getAccessToken() },
      headers: () => ({ "X-App-Variant": variant.id, "X-Device-Id": installId, "X-Platform": "web" }),
    }),
    storage,
    today: () => localDate(Date.now(), timeZone()),
    clock,
    isOnline: () => network.isOnline(),
    newId,
    localInput: () => localPlanInput(),
    onChangeSent: (kind, minutes) => analytics.track("plan_changed", { change_kind: kind, minutes }),
    logger,
  });
  network.subscribe((online) => {
    if (online) void planStore.getState().flushPendingChanges();
  });
  if (typeof document !== "undefined") watchPlanDay(planStore);

  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleFlush = () => {
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = setTimeout(() => void sync.flush(), 400);
  };

  const services: Services = {
    env,
    variant,
    deviceId: installId,
    flags,
    storage,
    kv,
    outbox,
    sync,
    auth,
    get merge() { return merge; },
    store,
    planStore,
    analytics,
    analyticsTransport,
    api,
    client,
    fetch: fetchImpl,
    srs: new SrsScheduler(),
    newId,
    softPrompt: new SoftPromptBudget(kv),
    billing: createBillingProvider({ fakeApi: Boolean(opts.interceptor), api, client }),
    logger,
    fakeApi: Boolean(opts.interceptor),
    interceptor: opts.interceptor,
    contentBaseUrl: contentBase(env.CDN_BASE_URL),
    applyServerFlags(map) {
      flags = createFlags(map ?? {});
      services.flags = flags;
    },
    async recordEnvelopes(events, local) {
      await storage.transaction(async (tx) => {
        if (local) await local(tx);
        for (const e of events) await tx.outbox.append(e);
      });
      scheduleFlush();
    },
    async record(type, payload, local) {
      await storage.transaction(async (tx) => {
        if (local) await local(tx);
        await outbox.record(tx, type, payload);
      });
      scheduleFlush();
    },
    async ensureSession() {
      if (await merge.hasPending()) {
        void merge.recover().catch(() => undefined);
        return;
      }
      const existing = await auth.getSession().catch(() => null);
      if (existing) {
        if (!existing.user.isAnonymous) void finalisePendingLink(existing);
        store
          .getState()
          .setSession({
            status: existing.user.isAnonymous ? "guest" : "signed_in",
            userId: existing.user.id,
            isGuest: existing.user.isAnonymous,
          });
        return;
      }
      try {
        // Without a site key (local, e2e) nothing loads and the sign-in sends no token.
        const key = env.TURNSTILE_SITE_KEY;
        const s = await auth.signInAnonymously(key ? { captchaToken: await captchaToken(key) } : undefined);
        store.getState().setSession({ status: "guest", userId: s.user.id, isGuest: true });
        void sync.resume();
      } catch (err) {
        // Local-only guest: keep writing to the outbox and retry on the next network change.
        logger.warn("auth.anonymous_failed", {
          code: err instanceof AuthError ? err.code : "unknown",
        });
        store.getState().setSession({ status: "local_guest", isGuest: true });
      }
    },
    async prepareLinkFinalisation(userId) {
      await kv.set(pendingLinkKey, JSON.stringify({ userId, key: newId() }));
    },
    finalisePendingLink,
    async pendingConsentUser() {
      const userId = await kv.get(pendingConsentKey);
      if (!userId) return null;
      const session = await auth.getSession();
      return session && !session.user.isAnonymous && session.user.id === userId ? userId : null;
    },
    async acknowledgeConsentPrompt(userId) {
      if (await kv.get(pendingConsentKey) === userId) await kv.delete(pendingConsentKey);
    },
    async refreshState(full = false) {
      try {
        await sync.pullState({ full });
      } catch {
        logger.warn("sync.pull_failed", { code: "refresh" });
      }
    },
  };

  const merge = createWebMergeAccount(services);
  await hydrateAppStore(store, storage).catch(() => undefined);
  if (await merge.hasPending()) {
    await sync.pause();
    void merge.recover().catch(() => undefined);
  }
  return services;
}
