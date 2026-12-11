import { AuthError, DevAuthClient, MergeCoordinator, supabaseConfig, type KeyValueStore, type MergeOutcome } from "@smriti/app-core";
import { ApiError, createApiClient, unwrap } from "@smriti/api-client";

import type { Services } from "../boot/services";
import { LazySupabaseAuthClient } from "../platform/lazyAuth";
import { createFetch, requestFetch, withDevLinkFlag } from "../platform/web";
import { googleCredential, type GoogleIdentity } from "./googleIdentity";
import { resetPlan } from "./plan";
import { clearAccountQueries } from "./queries";

/** IndexedDB is durable even when the browser has disabled localStorage. */
function mergeStore(s: Services, prefix: string): KeyValueStore {
  return {
    async get(key) {
      const row = await s.storage.session_state.get(prefix + key);
      return typeof row?.data === "string" ? row.data : null;
    },
    async set(key, value) {
      await s.storage.session_state.put({ key: prefix + key, data: value, updated_at: new Date().toISOString() });
    },
    async delete(key) {
      await s.storage.session_state.delete(prefix + key);
    },
  };
}

export interface WebMergeAccount {
  hasPending(): Promise<boolean>;
  completed(): Promise<Extract<MergeOutcome, { status: "done" }> | null>;
  acknowledge(mergeId: string): Promise<void>;
  begin(identity: GoogleIdentity): Promise<MergeOutcome>;
  recover(): Promise<MergeOutcome>;
  confirmGuardian(): Promise<MergeOutcome>;
  cancelGuardian(): Promise<MergeOutcome>;
}

/** Serialize account changes across tabs that share the same local profile. */
export async function withWebMergeLock<T>(operation: () => Promise<T>, required = false): Promise<T> {
  if (typeof navigator !== "undefined" && navigator.locks) return navigator.locks.request("smriti-account-merge", operation);
  if (required) throw new AuthError("unknown", "browser lock unavailable");
  return operation();
}

/** Separate credentials keep the guest signed in until the server has copied its progress. */
export function createWebMergeAccount(s: Services): WebMergeAccount {
  const store = mergeStore(s, "merge.");
  const env = s.env;
  const sb = supabaseConfig(env);
  const target = sb
    ? new LazySupabaseAuthClient({
        ...sb, storage: store,
        storageKey: "target-auth", detectSessionInUrl: false, autoRefreshToken: false,
      })
    : new DevAuthClient({ baseUrl: env.API_BASE_URL, fetch: withDevLinkFlag(createFetch(s.interceptor)), store, clock: () => Date.now() });
  const targetClient = (token: string) => createApiClient({
    baseUrl: env.API_BASE_URL, getAccessToken: async () => token, appVariant: s.variant.id,
    deviceId: s.deviceId, platform: "web", fetch: requestFetch(s.interceptor),
  });
  const coordinator = new MergeCoordinator({
    primary: s.auth, target, sync: s.sync, store, outboxCount: () => s.storage.outbox.count(),
    newKey: s.newId,
    async createIntent() {
      return (await unwrap(s.client.POST("/v1/account/merge-intents", { body: { has_unsent_events: false } }), s.client)).merge_intent;
    },
    isGuardianError: (error) => error instanceof ApiError && error.code === "account_is_guardian",
    isExpiredIntentError: (error) => error instanceof ApiError && error.code === "merge_intent_invalid",
    async start(intent, key, token, convertGuardian) {
      const client = targetClient(token);
      return (await unwrap(client.POST("/v1/account/merges", {
        body: { merge_intent: intent, include_progress: true, convert_guardian: convertGuardian },
        params: { header: { "Idempotency-Key": key } },
      }), client)).merge_id;
    },
    async status(mergeId, token) {
      const client = targetClient(token);
      const result = await unwrap(client.GET("/v1/account/merges/{merge_id}", { params: { path: { merge_id: mergeId } } }), client);
      return { status: result.status, stats: result.stats, failureCode: result.failure_code };
    },
  });

  let timer: ReturnType<typeof setTimeout> | null = null;
  let running: Promise<MergeOutcome> | null = null;
  let runningRecover = false;
  const finish = async (result: MergeOutcome) => {
    if (result.status === "done" || result.status === "failed") {
      // Another account than the guest on screen: drop its plan and account queries (as finishSignIn).
      if (s.store.getState().session.userId !== result.targetUserId) {
        await resetPlan(s);
        clearAccountQueries();
      }
      s.store.getState().setSession({ status: "signed_in", userId: result.targetUserId, isGuest: false });
      await s.softPrompt.clear();
      await s.refreshState(true);
      // The restore can finish before the sign-in screen mounts after a reload.
      if (result.status === "done") await store.set("completed", JSON.stringify(result)).catch(() => undefined);
      // Do not sign out the secondary SDK: its tokens now belong to the primary session.
      await store.delete(env.AUTH_MODE === "supabase" ? "target-auth" : "auth.dev.session");
      if (result.status === "done" && typeof window !== "undefined") window.dispatchEvent(new CustomEvent("smriti:merge-completed", { detail: result }));
    } else if (result.status === "pending") {
      schedule();
    } else if (result.status === "guardian" && typeof window !== "undefined") {
      window.dispatchEvent(new Event("smriti:merge-guardian"));
    } else if (result.status === "none" && s.sync.getStatus() === "paused") {
      const current = await s.auth.reloadSession();
      if (current) s.store.getState().setSession({ status: current.user.isAnonymous ? "guest" : "signed_in", userId: current.user.id, isGuest: current.user.isAnonymous });
      await s.sync.unpause();
      await s.refreshState(true);
    }
    return result;
  };
  const schedule = (delay = 5_000) => {
    if (!timer) timer = setTimeout(() => { timer = null; void recover().catch(() => undefined); }, delay);
  };
  const run = (operation: () => Promise<MergeOutcome>, recovering = false): Promise<MergeOutcome> => {
    // A tap (confirm, cancel) waits for a background recover and then runs; a second tap on the same
    // action shares the run that is going.
    if (running && !recovering && runningRecover) return running.catch(() => undefined).then(() => run(operation));
    if (!running) runningRecover = recovering;
    if (!running) running = (async () => {
      try {
        // Multiple tabs share the guest database and the secondary credential store.
        return await withWebMergeLock(async () => finish(await operation()), true);
      }
      catch (error) {
        if (await coordinator.hasPending()) schedule(30_000);
        throw error;
      }
    })().finally(() => { running = null; });
    return running;
  };
  const recover = () => run(() => coordinator.resume(), true);
  return {
    hasPending: () => coordinator.hasPending(),
    completed: async () => {
      const raw = await store.get("completed");
      if (!raw) return null;
      try {
        const result: unknown = JSON.parse(raw);
        if (!result || typeof result !== "object") return null;
        const value = result as Record<string, unknown>;
        const session = await s.auth.getSession();
        if (value.status !== "done" || typeof value.mergeId !== "string" || typeof value.targetUserId !== "string" || session?.user.id !== value.targetUserId || session.user.isAnonymous) return null;
        if (value.stats !== null && (typeof value.stats !== "object" || Array.isArray(value.stats))) return null;
        return value as Extract<MergeOutcome, { status: "done" }>;
      } catch { return null; }
    },
    acknowledge: async (mergeId) => {
      const raw = await store.get("completed");
      if (raw && (JSON.parse(raw) as { mergeId?: unknown }).mergeId === mergeId) await store.delete("completed");
    },
    begin: (identity) => run(async () => {
      if (await coordinator.hasPending()) return coordinator.resume();
      await target.signInWithIdToken(googleCredential(identity));
      return coordinator.begin();
    }),
    recover,
    confirmGuardian: () => run(() => coordinator.confirmGuardian()),
    cancelGuardian: () => run(async () => {
      const result = await coordinator.cancelGuardian();
      await store.delete(env.AUTH_MODE === "supabase" ? "target-auth" : "auth.dev.session");
      return result;
    }),
  };
}
