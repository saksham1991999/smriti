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
});
