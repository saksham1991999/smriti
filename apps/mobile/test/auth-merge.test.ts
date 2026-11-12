import { waitFor } from '@testing-library/react-native';

import { SmritiApp } from '../src/services/app';
import { createTestApp } from './harness';

const identity = { email: 'restore@example.test', name: 'Learner' };

test('adds the guest events to the confirmed existing account', async () => {
  const { app, fake } = createTestApp();
  const account = fake.addLearner({ ...identity, birthYear: 2000 });
  try {
    await app.boot();
    await app.ensureSession();
    const guestId = (await app.auth.getSession())!.user.id;
    await app.record('lesson_card_viewed', { topic_id: 'topic-a', card_id: 'card-a', index: 0, ms_on_card: 1000 });
    await app.syncNow();
    expect(await app.continueWithGoogle(identity)).toEqual({ status: 'merge_needed' });
    expect((await app.auth.getSession())?.user.id).toBe(guestId);
    expect(await app.mergeGuestProgress()).toEqual({ status: 'restored' });
    expect((await app.auth.getSession())?.user.id).toBe(account.id);
    expect(fake.users.has(guestId)).toBe(false);
    expect(account.events.some((event) => event.type === 'lesson_card_viewed')).toBe(true);
    expect(await app.deps.stores.storage.outbox.count()).toBe(0);
  } finally { app.stop(); }
});

test('replays a lost merge response after the app restarts', async () => {
  const { app, fake } = createTestApp();
  const account = fake.addLearner({ ...identity, birthYear: 2000 });
  let reopened: SmritiApp | undefined;
  try {
    await app.boot();
    await app.ensureSession();
    const guestId = (await app.auth.getSession())!.user.id;
    await app.record('lesson_card_viewed', { topic_id: 'topic-a', card_id: 'card-a', index: 0, ms_on_card: 1000 });
    await app.syncNow();
    await app.continueWithGoogle(identity);
    fake.loseNextMergeResponse = true;
    expect(await app.mergeGuestProgress()).toEqual({ status: 'merge_pending' });
    expect((await app.auth.getSession())?.user.id).toBe(guestId);
    expect(await app.merge.hasPending()).toBe(true);
    await expect(app.signOut()).rejects.toMatchObject({ message: 'merge in progress' });
    expect(await app.merge.hasPending()).toBe(true);
    app.stop();
    reopened = new SmritiApp(app.deps);
    await reopened.boot();
    await waitFor(async () => expect((await reopened!.auth.getSession())?.user.id).toBe(account.id));
    await waitFor(async () => expect(await reopened!.merge.hasPending()).toBe(false));
    expect(account.events.filter((event) => event.type === 'lesson_card_viewed')).toHaveLength(1);
  } finally { app.stop(); reopened?.stop(); }
});

test('keeps the guest and unsent events when the network cannot sync them', async () => {
  const { app, fake } = createTestApp();
  fake.addLearner({ ...identity, birthYear: 2000 });
  try {
    await app.boot();
    await app.ensureSession();
    const guestId = (await app.auth.getSession())!.user.id;
    fake.failSyncWith = 503;
    await app.record('lesson_card_viewed', { topic_id: 'topic-a', card_id: 'card-a', index: 0, ms_on_card: 1000 });
    await app.continueWithGoogle(identity);
    expect(await app.mergeGuestProgress()).toEqual({ status: 'error', code: 'network' });
    expect((await app.auth.getSession())?.user.id).toBe(guestId);
    expect(await app.deps.stores.storage.outbox.count()).toBe(1);
    expect(await app.merge.hasPending()).toBe(false);
  } finally { app.stop(); }
});

test('opens local learning while secure storage is temporarily unavailable', async () => {
  const { app } = createTestApp();
  let unavailable = true;
  const original = app.deps.stores.secure.get.bind(app.deps.stores.secure);
  jest.spyOn(app.deps.stores.secure, 'get').mockImplementation(async (key) => {
    if (unavailable) throw new Error('locked');
    return original(key);
  });
  try {
    await app.boot();
    expect(app.ui.getState().ready).toBe(true);
    expect(app.sync.getStatus()).toBe('paused');
    await app.record('lesson_card_viewed', { topic_id: 'topic-a', card_id: 'card-a', index: 0, ms_on_card: 1000 });
    expect(await app.deps.stores.storage.outbox.count()).toBe(1);
    unavailable = false;
    await app.merge.recover();
    await waitFor(async () => expect((await app.auth.getSession())?.user.isAnonymous).toBe(true));
    await app.syncNow();
    expect(await app.deps.stores.storage.outbox.count()).toBe(0);
  } finally { app.stop(); }
});

test('asks before converting a parent account and can keep the guest unchanged', async () => {
  const { app, fake } = createTestApp();
  const account = fake.addLearner({ ...identity, birthYear: 2000 });
  fake.guardianOnly.add(account.id);
  try {
    await app.boot();
    await app.ensureSession();
    const guestId = (await app.auth.getSession())!.user.id;
    await app.continueWithGoogle(identity);
    expect(await app.mergeGuestProgress()).toEqual({ status: 'guardian_merge' });
    expect((await app.auth.getSession())?.user.id).toBe(guestId);
    expect(await app.resolveGuardianMerge(false)).toEqual({ status: 'cancelled' });
    expect(await app.merge.hasPending()).toBe(false);
    expect(fake.guardianOnly.has(account.id)).toBe(true);
    expect((await app.auth.getSession())?.user.id).toBe(guestId);
  } finally { app.stop(); }
});

test('merges into a parent account only after its owner confirms', async () => {
  const { app, fake } = createTestApp();
  const account = fake.addLearner({ ...identity, birthYear: 2000 });
  fake.guardianOnly.add(account.id);
  try {
    await app.boot();
    await app.ensureSession();
    await app.continueWithGoogle(identity);
    expect(await app.mergeGuestProgress()).toEqual({ status: 'guardian_merge' });
    expect(await app.resolveGuardianMerge(true)).toEqual({ status: 'restored' });
    expect((await app.auth.getSession())?.user.id).toBe(account.id);
    expect(fake.guardianOnly.has(account.id)).toBe(false);
  } finally { app.stop(); }
});

test('a confirm tapped during a background recover still converts the parent account', async () => {
  const { app, fake } = createTestApp();
  const account = fake.addLearner({ ...identity, birthYear: 2000 });
  fake.guardianOnly.add(account.id);
  try {
    await app.boot();
    await app.ensureSession();
    await app.continueWithGoogle(identity);
    expect(await app.mergeGuestProgress()).toEqual({ status: 'guardian_merge' });
    const recovering = app.merge.recover();
    expect(await app.resolveGuardianMerge(true)).toEqual({ status: 'restored' });
    await recovering;
    expect((await app.auth.getSession())?.user.id).toBe(account.id);
  } finally { app.stop(); }
});

test('restores the parent-account choice after restart', async () => {
  const { app, fake } = createTestApp();
  const account = fake.addLearner({ ...identity, birthYear: 2000 });
  fake.guardianOnly.add(account.id);
  let reopened: SmritiApp | undefined;
  try {
    await app.boot();
    await app.ensureSession();
    await app.continueWithGoogle(identity);
    expect(await app.mergeGuestProgress()).toEqual({ status: 'guardian_merge' });
    app.stop();
    reopened = new SmritiApp(app.deps);
    await reopened.boot();
    await waitFor(() => expect(reopened!.ui.getState().lastAuth?.kind).toBe('guardian_merge'));
    expect(await reopened.resolveGuardianMerge(true)).toEqual({ status: 'restored' });
    expect((await reopened.auth.getSession())?.user.id).toBe(account.id);
  } finally { app.stop(); reopened?.stop(); }
});
