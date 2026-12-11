import type { KeyValueStore } from '../storage/types';
import type { SyncClient } from '../sync/client';
import { AuthError, type AuthClient } from './types';

/** The token is device-bound. Store this record with the platform's account credentials. */
export interface PendingMerge {
  version: 1;
  sourceUserId: string;
  targetUserId: string;
  intent: string;
  requestKey: string;
  mergeId: string | null;
  guardianRequired: boolean;
  convertGuardian: boolean;
}

export interface MergeStatus {
  status: 'queued' | 'running' | 'failed' | 'done';
  stats: Record<string, unknown> | null;
  failureCode: string | null;
}

export type MergeOutcome =
  | { status: 'none' }
  | { status: 'guardian' }
  | { status: 'pending'; mergeId: string | null }
  | { status: 'failed'; mergeId: string; targetUserId: string; code: string | null }
  | { status: 'done'; mergeId: string; targetUserId: string; stats: Record<string, unknown> | null };

const PENDING_KEY = 'auth.pending-merge.v1';

/**
 * Keeps the guest session until the worker confirms the copy. A saved request can be replayed
 * with the same key if the API accepted it but the response was lost.
 */
export class MergeCoordinator {
  private active: Promise<MergeOutcome> | null = null;

  constructor(private readonly deps: {
    primary: AuthClient;
    target: AuthClient;
    sync: Pick<SyncClient, 'flush' | 'pause' | 'unpause'>;
    outboxCount: () => Promise<number>;
    store: KeyValueStore;
    newKey: () => string;
    createIntent: () => Promise<string>;
    start: (intent: string, key: string, accessToken: string, convertGuardian: boolean) => Promise<string>;
    status: (mergeId: string, accessToken: string) => Promise<MergeStatus>;
    isGuardianError: (error: unknown) => boolean;
    isExpiredIntentError: (error: unknown) => boolean;
  }) {}

  async hasPending(): Promise<boolean> {
    return (await this.deps.store.get(PENDING_KEY)) !== null;
  }

  /** The target must already be signed in on a separate, persisted auth client. */
  begin(): Promise<MergeOutcome> {
    return this.exclusive(async () => {
      if (await this.hasPending()) {
        await this.deps.sync.pause();
        return this.advance();
      }
      const [guest, target] = await Promise.all([this.deps.primary.getSession(), this.deps.target.getSession()]);
      if (!guest?.user.isAnonymous || !target || target.user.isAnonymous || guest.user.id === target.user.id) {
        throw new AuthError('invalid_credentials', 'guest and separate account required');
      }
      await this.deps.sync.flush();
      if (await this.deps.outboxCount()) throw new AuthError('network', 'guest progress has not synced');
      await this.deps.sync.pause();
      let saved = false;
      try {
        const current = await this.deps.primary.getSession();
        if (current?.user.id !== guest.user.id || !current.user.isAnonymous) {
          throw new AuthError('invalid_credentials', 'guest account changed');
        }
        const pending: PendingMerge = {
          version: 1,
          sourceUserId: guest.user.id,
          targetUserId: target.user.id,
          intent: await this.deps.createIntent(),
          requestKey: this.deps.newKey(),
          mergeId: null,
          guardianRequired: false,
          convertGuardian: false,
        };
        await this.save(pending);
        saved = true;
        return await this.advance();
      } catch (error) {
        // Once saved, the API may have accepted the request. Keep the record and guest session.
        if (!saved) await this.deps.sync.unpause();
        throw error;
      }
    });
  }

  /** Call at startup and on reconnect, before starting guest sync. */
  resume(): Promise<MergeOutcome> {
    return this.exclusive(async () => {
      if (!(await this.hasPending())) return { status: 'none' };
      await this.deps.sync.pause();
      return this.advance();
    });
  }

  /** Continue only after the account owner agrees to use their parent account for learning. */
  confirmGuardian(): Promise<MergeOutcome> {
    return this.exclusive(async () => {
      await this.deps.sync.pause();
      const pending = await this.read();
      if (!pending?.guardianRequired || pending.mergeId) throw new AuthError('invalid_credentials', 'guardian confirmation unavailable');
      pending.guardianRequired = false;
      pending.convertGuardian = true;
      pending.requestKey = this.deps.newKey();
      await this.save(pending);
      return this.advance();
    });
  }

  /** The server rejected the request before starting it, so the guest can choose another account. */
  cancelGuardian(): Promise<MergeOutcome> {
    return this.exclusive(async () => {
      const pending = await this.read();
      if (!pending?.guardianRequired || pending.mergeId) throw new AuthError('invalid_credentials', 'guardian cancellation unavailable');
      const current = await this.deps.primary.getSession();
      if (!current?.user.isAnonymous || current.user.id !== pending.sourceUserId) {
        throw new AuthError('invalid_credentials', 'guest account changed');
      }
      await this.deps.store.delete(PENDING_KEY);
      await this.deps.sync.unpause();
      return { status: 'none' };
    });
  }

  private exclusive(fn: () => Promise<MergeOutcome>): Promise<MergeOutcome> {
    if (!this.active) this.active = fn().finally(() => { this.active = null; });
    return this.active;
  }

  private async read(): Promise<PendingMerge | null> {
    const raw = await this.deps.store.get(PENDING_KEY);
    if (raw === null) return null;
    let value: unknown;
    try { value = JSON.parse(raw); } catch { throw new AuthError('unknown', 'invalid merge recovery record'); }
    if (!value || typeof value !== 'object') throw new AuthError('unknown', 'invalid merge recovery record');
    const record = value as Partial<PendingMerge>;
    if (record.version !== 1 || typeof record.sourceUserId !== 'string' || !record.sourceUserId ||
      typeof record.targetUserId !== 'string' || !record.targetUserId ||
      typeof record.intent !== 'string' || !record.intent || typeof record.requestKey !== 'string' || !record.requestKey ||
      (record.mergeId !== null && typeof record.mergeId !== 'string')) {
      throw new AuthError('unknown', 'invalid merge recovery record');
    }
    if (record.guardianRequired !== undefined && typeof record.guardianRequired !== 'boolean' ||
        record.convertGuardian !== undefined && typeof record.convertGuardian !== 'boolean') {
      throw new AuthError('unknown', 'invalid merge recovery record');
    }
    return { ...record, guardianRequired: record.guardianRequired ?? false, convertGuardian: record.convertGuardian ?? false } as PendingMerge;
  }

  private save(record: PendingMerge): Promise<void> {
    return this.deps.store.set(PENDING_KEY, JSON.stringify(record));
  }

  private async advance(): Promise<MergeOutcome> {
    const pending = await this.read();
    if (!pending) return { status: 'none' };
    if (pending.guardianRequired) return { status: 'guardian' };
    const [current, target] = await Promise.all([
      this.deps.primary.getSession().catch((error: unknown) => {
        // The worker may already have deleted the guest before the app restarts.
        if (error instanceof AuthError && error.code === 'session_ended') return null;
        throw error;
      }),
      this.deps.target.getSession(),
    ]);
    if ((current && (current.user.id !== pending.sourceUserId && current.user.id !== pending.targetUserId ||
        current.user.id === pending.sourceUserId && !current.user.isAnonymous ||
        current.user.id === pending.targetUserId && current.user.isAnonymous)) ||
      !target || target.user.id !== pending.targetUserId || target.user.isAnonymous) {
      throw new AuthError('invalid_credentials', 'merge account changed');
    }
    if (!pending.mergeId) {
      try {
        pending.mergeId = await this.deps.start(pending.intent, pending.requestKey, target.accessToken, pending.convertGuardian);
      } catch (error) {
        // An expired intent (410) means the server never started the merge: drop the record and resume sync.
        if (this.deps.isExpiredIntentError(error) && current?.user.id === pending.sourceUserId && current.user.isAnonymous) {
          await this.deps.store.delete(PENDING_KEY);
          await this.deps.sync.unpause();
          throw error;
        }
        if (!this.deps.isGuardianError(error)) throw error;
        pending.guardianRequired = true;
        await this.save(pending);
        return { status: 'guardian' };
      }
      await this.save(pending);
    }
    const result = await this.deps.status(pending.mergeId, target.accessToken);
    if (result.status !== 'done' && result.status !== 'failed') return { status: 'pending', mergeId: pending.mergeId };
    // The server never retries a failed merge and blocks the guest's sync, so end on the verified account.
    if (current?.user.id !== pending.targetUserId) {
      await this.deps.primary.adoptSession(this.deps.target, { id: pending.targetUserId, isAnonymous: false });
    }
    await this.deps.store.delete(PENDING_KEY);
    await this.deps.sync.unpause();
    if (result.status === 'failed') return { status: 'failed', mergeId: pending.mergeId, targetUserId: pending.targetUserId, code: result.failureCode };
    return { status: 'done', mergeId: pending.mergeId, targetUserId: pending.targetUserId, stats: result.stats };
  }
}
