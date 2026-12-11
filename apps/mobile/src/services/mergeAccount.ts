import {
  AuthError, DevAuthClient, MergeCoordinator, SupabaseAuthClient,
  type IdTokenCredential, type KeyValueStore, type MergeOutcome,
} from '@smriti/app-core';
import { ApiError, unwrap } from '@smriti/api-client';

import { createAuthClient } from '../auth/client';
import { createMobileApiClient } from './api';
import type { SmritiApp } from './app';

type Result = MergeOutcome | { status: 'cancelled' };

/** A separate Keychain/Keystore namespace keeps the guest and target sessions independent. */
function mergeStore(app: SmritiApp): KeyValueStore {
  const secure = app.deps.stores.secure;
  return {
    get: (key) => secure.get(`merge.${key}`),
    set: (key, value) => secure.set(`merge.${key}`, value),
    delete: (key) => secure.delete(`merge.${key}`),
  };
}

export class MobileMergeAccount {
  private readonly store: KeyValueStore;
  private readonly target: DevAuthClient | SupabaseAuthClient;
  private readonly coordinator: MergeCoordinator;
  private timer: unknown = null;
  private running: Promise<Result> | null = null;
  private recovering = false;
  private recoveredCompletion = false;

  constructor(private readonly app: SmritiApp, private readonly onDone: (failed: boolean) => Promise<void>) {
    const { env, variant, fetch, clock, platform, deviceId, appVersion } = app.deps;
    this.store = mergeStore(app);
    this.target = createAuthClient(app.deps, { storage: this.store, storageKey: 'target-auth', autoRefreshToken: false });
    const client = (token: string) => createMobileApiClient({
      baseUrl: env.API_BASE_URL, fetch, getAccessToken: async () => token, variant: variant.id,
      platform, deviceId, ...(appVersion ? { appVersion } : {}),
    });
    this.coordinator = new MergeCoordinator({
      primary: app.auth, target: this.target, sync: app.sync, store: this.store,
      outboxCount: () => app.deps.stores.storage.outbox.count(), newKey: app.newId,
      async createIntent() {
        return (await unwrap(app.api.POST('/v1/account/merge-intents', { body: { has_unsent_events: false } }))).merge_intent;
      },
      isGuardianError: (error) => error instanceof ApiError && error.code === 'account_is_guardian',
      isExpiredIntentError: (error) => error instanceof ApiError && error.code === 'merge_intent_invalid',
      async start(intent, key, token, convertGuardian) {
        return (await unwrap(client(token).POST('/v1/account/merges', {
          body: { merge_intent: intent, include_progress: true, convert_guardian: convertGuardian },
          params: { header: { 'Idempotency-Key': key } },
        }))).merge_id;
      },
      async status(mergeId, token) {
        const result = await unwrap(client(token).GET('/v1/account/merges/{merge_id}', { params: { path: { merge_id: mergeId } } }));
        return { status: result.status, stats: result.stats, failureCode: result.failure_code };
      },
    });
  }

  hasPending(): Promise<boolean> { return this.coordinator.hasPending(); }
  isRunning(): boolean { return this.running !== null; }

  /** A null credential opens Google again in the system browser for the separate account. */
  begin(credential: IdTokenCredential | null): Promise<Result> {
    return this.run(async () => {
      if (await this.coordinator.hasPending()) return this.coordinator.resume();
      if (credential) await this.target.signInWithIdToken(credential);
      else {
        if (!(this.target instanceof SupabaseAuthClient) || !this.app.deps.oauthBrowser) throw new AuthError('unknown');
        this.app.deps.oauthBrowser.ensureSecureCrypto();
        const result = await this.target.googleOAuth({
          redirectTo: `${this.app.deps.variant.scheme}://auth/callback`, open: this.app.deps.oauthBrowser.open, link: false,
        });
        if (result.status === 'cancelled') return { status: 'cancelled' };
        if (result.status !== 'signed_in') throw new AuthError('identity_already_exists');
      }
      return this.coordinator.begin();
    });
  }

  recover(): Promise<Result> { return this.run(() => this.coordinator.resume(), true); }
  consumeRecoveredCompletion(): boolean {
    const completed = this.recoveredCompletion;
    this.recoveredCompletion = false;
    return completed;
  }
  confirmGuardian(): Promise<Result> { return this.run(() => this.coordinator.confirmGuardian()); }
  cancelGuardian(): Promise<Result> {
    return this.run(async () => {
      const result = await this.coordinator.cancelGuardian();
      await this.store.delete(this.target instanceof SupabaseAuthClient ? 'target-auth' : 'auth.dev.session');
      return result;
    });
  }

  stop(): void {
    if (this.timer !== null) this.app.deps.scheduler.clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(delay = 5_000): void {
    if (this.timer !== null) return;
    this.timer = this.app.deps.scheduler.setTimeout(() => {
      this.timer = null;
      void this.recover().catch(() => undefined);
    }, delay);
  }

  private run(operation: () => Promise<Result>, recovering = false): Promise<Result> {
    // A tap (confirm, cancel) waits for a background recover and then runs; a second tap on the same
    // action shares the run that is going.
    if (this.running && !recovering && this.recovering) return this.running.catch(() => undefined).then(() => this.run(operation));
    if (!this.running) this.recovering = recovering;
    if (!this.running) this.running = (async () => {
      try {
        const result = await operation();
        if (result.status === 'done' || result.status === 'failed') {
          if (recovering && result.status === 'done') this.recoveredCompletion = true;
          await this.onDone(result.status === 'failed');
          await this.store.delete(this.target instanceof SupabaseAuthClient ? 'target-auth' : 'auth.dev.session');
        } else if (result.status === 'pending') this.schedule();
        else if (result.status === 'guardian') this.app.ui.setState({ lastAuth: { kind: 'guardian_merge', at: new Date(this.app.deps.clock()).toISOString() } });
        else if (result.status === 'none' && this.app.sync.getStatus() === 'paused') {
          const current = await this.app.auth.reloadSession();
          if (current) this.app.store.getState().setSession({ status: current.user.isAnonymous ? 'guest' : 'signed_in', userId: current.user.id, isGuest: current.user.isAnonymous });
          await this.app.sync.unpause();
          if (!current) void this.app.ensureSession();
        }
        return result;
      } catch (error) {
        const shouldRetry = this.app.sync.getStatus() === 'paused' || await this.hasPending().catch(() => true);
        if (shouldRetry) this.schedule(30_000);
        throw error;
      }
    })().finally(() => { this.running = null; });
    return this.running;
  }
}
