import { describe, expect, it, vi } from 'vitest';

import { AuthError, MemoryKeyValueStore, MergeCoordinator, type AuthClient, type AuthSession, type MergeStatus } from '../src';

const session = (id: string, isAnonymous: boolean): AuthSession => ({
  accessToken: `token-${id}`, refreshToken: `refresh-${id}`, expiresAt: null, user: { id, isAnonymous },
});

function setup() {
  let primarySession: AuthSession | null = session('guest', true);
  let targetSession: AuthSession | null = session('target', false);
  let outboxCount = 0;
  let keyCount = 0;
  let mergeStatus: MergeStatus = { status: 'done', stats: { lessons_added: 2 }, failureCode: null };
  let pause = false;
  const store = new MemoryKeyValueStore();
  const primary = {
    getSession: async () => primarySession,
    adoptSession: vi.fn(async (other: AuthClient, expected: AuthSession['user']) => {
      const candidate = await other.getSession();
      if (!candidate || candidate.user.id !== expected.id) throw new AuthError('invalid_credentials');
      primarySession = candidate;
      return candidate;
    }),
  } as unknown as AuthClient;
  const target = { getSession: async () => targetSession } as unknown as AuthClient;
  const sync = {
    flush: vi.fn(async () => ({ status: 'idle' as const, sent: 0, accepted: 0, rejected: 0 })),
    pause: vi.fn(async () => { pause = true; }),
    unpause: vi.fn(async () => { pause = false; return { status: 'idle' as const, sent: 0, accepted: 0, rejected: 0 }; }),
  };
  const start = vi.fn(async (_intent: string, _key: string, _token: string, _convertGuardian: boolean) => 'merge-1');
  const status = vi.fn(async (_id: string, _token: string) => mergeStatus);
  const deps = { primary, target, sync, outboxCount: async () => outboxCount, store, newKey: () => `request-${++keyCount}`, createIntent: async () => 'intent-1', start, status, isGuardianError: (error: unknown) => error instanceof Error && error.message === 'account_is_guardian', isExpiredIntentError: (error: unknown) => error instanceof Error && error.message === 'merge_intent_invalid' };
  return {
    deps, store, sync, start, status, primary,
    coordinator: () => new MergeCoordinator(deps),
    primarySession: () => primarySession,
    setPrimary: (value: AuthSession | null) => { primarySession = value; },
    isPaused: () => pause,
    setTarget: (value: AuthSession | null) => { targetSession = value; },
    setOutboxCount: (value: number) => { outboxCount = value; },
    setStatus: (value: MergeStatus) => { mergeStatus = value; },
  };
}

describe('MergeCoordinator', () => {
  it('switches to the verified account only after the merge finishes', async () => {
    const t = setup();
    const outcome = await t.coordinator().begin();
    expect(outcome).toEqual({ status: 'done', mergeId: 'merge-1', targetUserId: 'target', stats: { lessons_added: 2 } });
    expect(t.start).toHaveBeenCalledWith('intent-1', 'request-1', 'token-target', false);
    expect(t.status).toHaveBeenCalledWith('merge-1', 'token-target');
    expect(t.primarySession()?.user.id).toBe('target');
    expect(t.isPaused()).toBe(false);
    expect(await t.coordinator().hasPending()).toBe(false);
  });

  it('replays the same request after its accepted response is lost', async () => {
    const t = setup();
    t.start.mockRejectedValueOnce(new Error('connection lost'));
    await expect(t.coordinator().begin()).rejects.toThrow('connection lost');
    expect(t.primarySession()?.user.id).toBe('guest');
    expect(t.isPaused()).toBe(true);
    expect(await t.coordinator().hasPending()).toBe(true);
    expect((await t.coordinator().resume()).status).toBe('done');
    expect(t.start.mock.calls).toEqual([
      ['intent-1', 'request-1', 'token-target', false], ['intent-1', 'request-1', 'token-target', false],
    ]);
  });

  it('keeps the guest and its pending record while the worker is running', async () => {
    const t = setup();
    t.setStatus({ status: 'running', stats: null, failureCode: null });
    expect(await t.coordinator().begin()).toEqual({ status: 'pending', mergeId: 'merge-1' });
    expect(t.primarySession()?.user.id).toBe('guest');
    expect(t.isPaused()).toBe(true);
    expect(await t.coordinator().hasPending()).toBe(true);
  });

  it('ends a failed merge on the verified account so sync and sign-out work again', async () => {
    const t = setup();
    t.setStatus({ status: 'running', stats: null, failureCode: null });
    await t.coordinator().begin();
    t.setStatus({ status: 'failed', stats: null, failureCode: 'merge_error' });
    expect(await t.coordinator().resume()).toEqual({ status: 'failed', mergeId: 'merge-1', targetUserId: 'target', code: 'merge_error' });
    expect(t.primarySession()?.user.id).toBe('target');
    expect(t.isPaused()).toBe(false);
    expect(await t.coordinator().hasPending()).toBe(false);
  });

  it('does not send guest progress to a different target on recovery', async () => {
    const t = setup();
    t.start.mockRejectedValueOnce(new Error('offline'));
    await expect(t.coordinator().begin()).rejects.toThrow('offline');
    t.setTarget(session('another-account', false));
    await expect(t.coordinator().resume()).rejects.toMatchObject({ code: 'invalid_credentials' });
    expect(t.start).toHaveBeenCalledTimes(1);
    expect(t.primarySession()?.user.id).toBe('guest');
  });

  it('refuses to start while guest events are unsent', async () => {
    const t = setup();
    t.setOutboxCount(1);
    await expect(t.coordinator().begin()).rejects.toMatchObject({ code: 'network' });
    expect(t.sync.pause).not.toHaveBeenCalled();
    expect(t.start).not.toHaveBeenCalled();
    expect(await t.coordinator().hasPending()).toBe(false);
  });

  it('can finish recovery after the primary session was adopted but clearing the record failed', async () => {
    const t = setup();
    const remove = t.store.delete.bind(t.store);
    vi.spyOn(t.store, 'delete').mockRejectedValueOnce(new Error('storage unavailable')).mockImplementation(remove);
    await expect(t.coordinator().begin()).rejects.toThrow('storage unavailable');
    expect(t.primarySession()?.user.id).toBe('target');
    expect(t.isPaused()).toBe(true);
    expect((await t.coordinator().resume()).status).toBe('done');
    expect(t.primary.adoptSession).toHaveBeenCalledTimes(1);
    expect(t.isPaused()).toBe(false);
  });

  it('pauses instead of discarding a corrupt recovery record', async () => {
    const t = setup();
    await t.store.set('auth.pending-merge.v1', '{bad');
    await expect(t.coordinator().resume()).rejects.toMatchObject({ code: 'unknown' });
    expect(t.isPaused()).toBe(true);
    expect(t.primarySession()?.user.id).toBe('guest');
  });

  it('leaves sync paused when another session completed the merge', async () => {
    const t = setup();
    t.setStatus({ status: 'running', stats: null, failureCode: null });
    await t.coordinator().begin();
    await t.store.delete('auth.pending-merge.v1');
    expect((await t.coordinator().resume()).status).toBe('none');
    expect(t.isPaused()).toBe(true);
  });

  it('requires explicit confirmation before using a parent account for learning', async () => {
    const t = setup();
    t.start.mockRejectedValueOnce(new Error('account_is_guardian'));
    expect(await t.coordinator().begin()).toEqual({ status: 'guardian' });
    expect(t.primarySession()?.user.id).toBe('guest');
    expect(t.isPaused()).toBe(true);
    expect(await t.coordinator().resume()).toEqual({ status: 'guardian' });
    expect(t.start).toHaveBeenCalledTimes(1);
    expect((await t.coordinator().confirmGuardian()).status).toBe('done');
    expect(t.start).toHaveBeenLastCalledWith('intent-1', 'request-2', 'token-target', true);
    expect(t.primarySession()?.user.id).toBe('target');
  });

  it('can cancel a rejected parent-account merge without changing the guest', async () => {
    const t = setup();
    t.start.mockRejectedValueOnce(new Error('account_is_guardian'));
    await t.coordinator().begin();
    expect(await t.coordinator().cancelGuardian()).toEqual({ status: 'none' });
    expect(await t.coordinator().hasPending()).toBe(false);
    expect(t.primarySession()?.user.id).toBe('guest');
    expect(t.isPaused()).toBe(false);
  });

  it('does not release guest events if the primary account changed before cancellation', async () => {
    const t = setup();
    t.start.mockRejectedValueOnce(new Error('account_is_guardian'));
    await t.coordinator().begin();
    t.setPrimary(session('another-account', false));
    await expect(t.coordinator().cancelGuardian()).rejects.toMatchObject({ code: 'invalid_credentials' });
    expect(await t.coordinator().hasPending()).toBe(true);
    expect(t.isPaused()).toBe(true);
  });

  it('replays a confirmed parent-account conversion after a lost response', async () => {
    const t = setup();
    t.start.mockRejectedValueOnce(new Error('account_is_guardian')).mockRejectedValueOnce(new Error('offline'));
    expect(await t.coordinator().begin()).toEqual({ status: 'guardian' });
    await expect(t.coordinator().confirmGuardian()).rejects.toThrow('offline');
    await expect(t.coordinator().cancelGuardian()).rejects.toMatchObject({ code: 'invalid_credentials' });
    expect((await t.coordinator().resume()).status).toBe('done');
    expect(t.start.mock.calls.map((args) => [args[1], args[3]])).toEqual([
      ['request-1', false], ['request-2', true], ['request-2', true],
    ]);
  });

  it('clears an unstarted merge whose intent expired, resumes sync, and lets the guest start again', async () => {
    const t = setup();
    t.start.mockRejectedValueOnce(new Error('offline'));
    await expect(t.coordinator().begin()).rejects.toThrow('offline');
    expect(t.isPaused()).toBe(true);
    t.start.mockRejectedValueOnce(new Error('merge_intent_invalid'));
    await expect(t.coordinator().resume()).rejects.toThrow('merge_intent_invalid');
    expect(await t.coordinator().hasPending()).toBe(false);
    expect(t.isPaused()).toBe(false);
    expect(t.primarySession()?.user.id).toBe('guest');
    expect((await t.coordinator().begin()).status).toBe('done');
    expect(t.start).toHaveBeenLastCalledWith('intent-1', 'request-2', 'token-target', false);
  });

  it('keeps the record when an expired intent arrives after the primary account changed', async () => {
    const t = setup();
    t.start.mockRejectedValueOnce(new Error('offline'));
    await expect(t.coordinator().begin()).rejects.toThrow('offline');
    t.setPrimary(session('target', false));
    t.start.mockRejectedValueOnce(new Error('merge_intent_invalid'));
    await expect(t.coordinator().resume()).rejects.toThrow('merge_intent_invalid');
    expect(await t.coordinator().hasPending()).toBe(true);
    expect(t.isPaused()).toBe(true);
  });
});
