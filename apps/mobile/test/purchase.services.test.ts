import { createTestApp } from './harness';

async function signedInApp() {
  const rig = createTestApp();
  await rig.app.boot();
  await rig.app.chooseLocale('en');
  expect(await rig.app.continueWithGoogle({ email: 'buyer@example.test', name: 'Buyer' })).toMatchObject({ status: expect.stringMatching(/linked|restored/) });
  return rig;
}

describe('purchasePro', () => {
  it('shows failed, not a stuck paywall, when the store throws', async () => {
    const { app } = await signedInApp();
    jest.spyOn(app.billing, 'offers').mockRejectedValue(new Error('revenuecat_not_configured'));
    await expect(app.purchasePro()).resolves.toEqual({ status: 'failed', code: 'store_unavailable' });
    app.stop();
  });

  it('opens one store purchase for two taps, and Check again only polls', async () => {
    const { app } = await signedInApp();
    const buy = jest.spyOn(app.billing, 'purchase');
    const [a, b] = await Promise.all([app.purchasePro({ pollMs: 10 }), app.purchasePro({ pollMs: 10 })]);
    expect(a).toBe(b);
    expect(buy).toHaveBeenCalledTimes(1);
    expect((await app.confirmPro({ pollMs: 10 })).status).toBe('done');
    expect(buy).toHaveBeenCalledTimes(1);
    app.stop();
  });
});
