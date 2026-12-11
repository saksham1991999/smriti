import { createTestApp } from './harness';

test('an Apple sign-in error is an error, and only a closed sheet is cancelled', async () => {
  const { app } = createTestApp();
  await app.boot();
  const signIn = jest.spyOn(app.deps.apple, 'signIn');
  signIn.mockRejectedValueOnce(Object.assign(new Error('auth failed'), { code: 'ERR_REQUEST_UNKNOWN' }));
  expect(await app.continueWithApple()).toEqual({ status: 'error', code: 'apple_failed' });
  signIn.mockResolvedValueOnce(null);
  expect(await app.continueWithApple()).toEqual({ status: 'cancelled' });
  app.stop();
});
