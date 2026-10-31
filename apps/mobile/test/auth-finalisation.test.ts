import { AuthError, devIdToken } from '@smriti/app-core';
import { waitFor } from '@testing-library/react-native';

import { SmritiApp } from '../src/services/app';
import { parentSession } from '../src/features/parent/session';
import { createTestApp } from './harness';

const pendingKey = 'auth.pending-link.v1';

test('a learner account cannot open the separate parent session', async () => {
  const { app } = createTestApp();
  try {
    await app.boot();
    await app.ensureSession();
    const identity = { email: 'learner@example.test', name: 'Learner' };
    await app.continueWithGoogle(identity);
    const learnerId = (await app.auth.getSession())?.user.id;
    const parent = parentSession(app);
    jest.spyOn(parent, 'mode').mockReturnValue('separate');
    expect(await parent.signIn(identity)).toBe('error');
    expect(parent.store.getState().unlocked).toBe(false);
    expect((await app.auth.getSession())?.user.id).toBe(learnerId);
  } finally { app.stop(); }
});

test('closes a parent session when the learner identity cannot be checked', async () => {
  const { app } = createTestApp();
  try {
    await app.boot();
    await app.ensureSession();
    const parent = parentSession(app);
    jest.spyOn(parent, 'mode').mockReturnValue('separate');
    jest.spyOn(app.auth, 'getSession').mockRejectedValueOnce(new AuthError('network'));
    expect(await parent.signIn({ email: 'parent@example.test', name: 'Parent' })).toBe('offline');
    await parent.reload();
    expect(parent.store.getState()).toMatchObject({ linked: false, unlocked: false });
  } finally { app.stop(); }
});

test('finalises an upgraded guest with the server', async () => {
  const { app, fake } = createTestApp();
  try {
    await app.boot();
    await app.ensureSession();
    expect(await app.continueWithGoogle({ email: 'learner@example.test', name: 'Learner' })).toEqual({ status: 'linked' });
    expect(fake.log.filter((entry) => entry.path === '/v1/auth/linked')).toMatchObject([{ status: 200 }]);
    expect(fake.users.get((await app.auth.getSession())!.user.id)?.signedUpAt).not.toBeNull();
    expect(await app.deps.stores.secure.get(pendingKey)).toBeNull();
  } finally { app.stop(); }
});

test('finalises a link completed before the app received the provider result', async () => {
  const { app, fake } = createTestApp();
  let reopened: SmritiApp | undefined;
  try {
    await app.boot();
    await app.ensureSession();
    const guest = await app.auth.getSession();
    await app.deps.stores.secure.set(pendingKey, JSON.stringify({ userId: guest!.user.id, key: app.newId() }));
    await app.auth.linkIdentity({ provider: 'google', idToken: devIdToken({ email: 'learner@example.test', name: 'Learner' }), nonce: 'test' });
    app.stop();
    reopened = new SmritiApp(app.deps);
    await reopened.boot();
    await reopened.ensureSession();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fake.log.filter((entry) => entry.path === '/v1/auth/linked')).toMatchObject([{ status: 200 }]);
    expect(await app.deps.stores.secure.get(pendingKey)).toBeNull();
  } finally { app.stop(); reopened?.stop(); }
});

test('does not finalise a pending link for a different account', async () => {
  const { app, fake } = createTestApp();
  try {
    await app.boot();
    await app.ensureSession();
    await app.continueWithGoogle({ email: 'learner@example.test', name: 'Learner' });
    const before = fake.log.filter((entry) => entry.path === '/v1/auth/linked').length;
    await app.deps.stores.secure.set(pendingKey, JSON.stringify({ userId: 'another-user', key: app.newId() }));
    await app.ensureSession();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fake.log.filter((entry) => entry.path === '/v1/auth/linked')).toHaveLength(before);
    expect(await app.deps.stores.secure.get(pendingKey)).not.toBeNull();
    await app.signOut();
    expect(await app.deps.stores.secure.get(pendingKey)).toBeNull();
  } finally { app.stop(); }
});

test('retries while the app stays open after the server recovers', async () => {
  const rig = createTestApp();
  let retry: (() => void) | undefined;
  const scheduler = {
    ...rig.app.deps.scheduler,
    setTimeout(fn: () => void, delay: number) {
      if (delay === 30_000) { retry = fn; return 'link-retry'; }
      return rig.app.deps.scheduler.setTimeout(fn, delay);
    },
    clearTimeout(id: unknown) {
      if (id !== 'link-retry') rig.app.deps.scheduler.clearTimeout(id);
    },
  };
  const app = new SmritiApp({ ...rig.app.deps, scheduler });
  try {
    rig.fake.failLinkedWith = 503;
    await app.boot();
    await app.ensureSession();
    await app.continueWithGoogle({ email: 'learner@example.test', name: 'Learner' });
    expect(retry).toBeDefined();
    rig.fake.failLinkedWith = null;
    retry!();
    await waitFor(async () => expect(await app.deps.stores.secure.get(pendingKey)).toBeNull());
    expect(rig.fake.log.filter((entry) => entry.path === '/v1/auth/linked').map((entry) => entry.status)).toEqual([503, 200]);
  } finally { app.stop(); rig.app.stop(); }
});

test('retries a failed finalisation after restart with the original idempotency key', async () => {
  const { app, fake } = createTestApp();
  const requests: string[] = [];
  const originalHandle = fake.handle.bind(fake);
  const handle = jest.spyOn(fake, 'handle').mockImplementation(async (url, init) => {
    if (url.endsWith('/v1/auth/linked')) requests.push(init.headers?.['idempotency-key'] ?? init.headers?.['Idempotency-Key'] ?? '');
    return originalHandle(url, init);
  });
  let reopened: SmritiApp | undefined;
  try {
    fake.failLinkedWith = 503;
    await app.boot();
    await app.ensureSession();
    expect(await app.continueWithGoogle({ email: 'learner@example.test', name: 'Learner' })).toEqual({ status: 'linked' });
    const pending = await app.deps.stores.secure.get(pendingKey);
    expect(pending).not.toBeNull();
    app.stop();
    fake.failLinkedWith = null;
    reopened = new SmritiApp(app.deps);
    await reopened.boot();
    await reopened.ensureSession();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fake.log.filter((entry) => entry.path === '/v1/auth/linked').map((entry) => entry.status)).toEqual([503, 200]);
    expect(requests).toHaveLength(2);
    expect(requests[0]).toBeTruthy();
    expect(requests[1]).toBe(requests[0]);
    expect(await app.deps.stores.secure.get(pendingKey)).toBeNull();
  } finally { app.stop(); reopened?.stop(); handle.mockRestore(); }
});
