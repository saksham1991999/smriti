import { load } from '../src/features/pet/game';
import { createTestApp } from './harness';

describe('game cache (pet, shop, quests)', () => {
  it('does not save a response that lands after the account changed', async () => {
    const { app } = createTestApp();
    await app.boot();
    await app.ensureSession();

    // Hold the pet request until the account has changed, as a sign-out or profile switch would.
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const pet = { name: 'Previous learner' } as never;
    jest.spyOn(app.api, 'GET').mockImplementation((async () => {
      await gate;
      return { data: pet, error: undefined, response: new Response('{}', { status: 200 }) };
    }) as never);
    const put = jest.spyOn(app.deps.stores.storage.session_state, 'put');

    const pending = load(app, 'pet');
    app.store.getState().setSession({ status: 'signed_in', userId: 'next-learner', isGuest: false });
    release();

    await expect(pending).resolves.toMatchObject({ data: pet, cached: false });
    expect(put).not.toHaveBeenCalledWith(expect.objectContaining({ key: 'game.pet.v1' }));
    app.stop();
  });

  it('does not return a saved copy of an account that signed in while the request failed', async () => {
    const { app } = createTestApp();
    await app.boot();
    await app.ensureSession();

    // The saved copy belongs to the account that signs in while the request is in flight.
    const pet = { name: 'Next learner' } as never;
    await app.deps.stores.storage.session_state.put({ key: 'game.pet.v1', data: { userId: 'next-learner', at: 1, data: pet } as never, updated_at: new Date(1).toISOString() });
    const network = new TypeError('Network request failed');
    let fail!: (err: Error) => void;
    const get = jest.spyOn(app.api, 'GET').mockImplementation((() => new Promise((_, reject) => {
      fail = reject;
    })) as never);

    const pending = load(app, 'pet');
    app.store.getState().setSession({ status: 'signed_in', userId: 'next-learner', isGuest: false });
    fail(network);

    await expect(pending).rejects.toBe(network);
    // The new account still gets its own copy, so the rejection above is not a missing row.
    get.mockImplementation((() => Promise.reject(network)) as never);
    await expect(load(app, 'pet')).resolves.toMatchObject({ data: pet, cached: true });
    app.stop();
  });
});
