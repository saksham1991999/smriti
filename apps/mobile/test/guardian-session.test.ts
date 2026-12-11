import { createEphemeralSession } from '../src/features/guardian/session';
import { createTestApp } from './harness';

const mockGoogleOAuth = jest.fn(async (_options: Record<string, unknown>) => ({ status: 'signed_in' as const, session: {} }));

// Only the ephemeral client is replaced; the app's own auth client stays real.
jest.mock('../src/auth/client', () => {
  const actual = jest.requireActual('../src/auth/client');
  const { SupabaseAuthClient } = require('@smriti/app-core');
  return {
    ...actual,
    createAuthClient: (deps: unknown, options: { storageKey: string }) =>
      options.storageKey.endsWith('ephemeral-auth')
        ? Object.assign(Object.create(SupabaseAuthClient.prototype), { googleOAuth: mockGoogleOAuth })
        : actual.createAuthClient(deps, options),
  };
});

test('native Google sign-in on the ephemeral client never passes an expected user id', async () => {
  const { app } = createTestApp();
  try {
    await app.boot();
    (app.deps as { google?: unknown }).google = { kind: 'native' };
    (app.deps as { oauthBrowser?: unknown }).oauthBrowser = { ensureSecureCrypto: () => undefined, open: async () => null };
    const session = createEphemeralSession(app);
    // The account check runs after sign-in (delete-account confirmSame), so the id is not sent here.
    await expect(session.signIn(undefined, 'user-a')).resolves.toBe('ok');
    expect(mockGoogleOAuth.mock.calls[0]?.[0]).not.toHaveProperty('expectedUserId');
  } finally {
    app.stop();
  }
});
