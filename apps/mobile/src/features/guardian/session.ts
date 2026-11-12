import { AuthError, DevAuthClient, MemoryKeyValueStore, SupabaseAuthClient, createNonce, createSupabaseClientForProfile, type AuthClient, type DevIdentity } from '@smriti/app-core';

import { withDevLinkFlag } from '../../auth/devLinkFetch';
import { createMobileApiClient, type ApiClient } from '../../services/api';
import type { SmritiApp } from '../../services/app';

export type SignInOutcome = 'ok' | 'cancelled' | 'offline' | 'error';

/**
 * A sign-in that lives only in memory (auth flow §6.10 step 2): the guardian on AUTH-19 signs in
 * on the teen's phone without touching the teen's session, and nothing is kept after `signOut`.
 * AUTH-15 uses the same kind of session to confirm the account owner before deleting.
 */
export interface EphemeralSession {
  readonly api: ApiClient;
  signIn(dev?: DevIdentity, expectedUserId?: string): Promise<SignInOutcome>;
  /** Sign in with Apple (iOS): the outcome and Apple's single-use authorization code. */
  signInApple(): Promise<{ outcome: SignInOutcome; authorizationCode: string | null }>;
  userId(): Promise<string | null>;
  signOut(): Promise<void>;
}

export function createEphemeralSession(app: SmritiApp): EphemeralSession {
  const deps = app.deps;
  const { env, variant } = deps;
  const store = new MemoryKeyValueStore();
  const auth: AuthClient =
    env.AUTH_MODE === 'supabase' && env.SUPABASE_URL && env.SUPABASE_ANON_KEY
      ? new SupabaseAuthClient(createSupabaseClientForProfile({ url: env.SUPABASE_URL, anonKey: env.SUPABASE_ANON_KEY, storage: store, storageKey: `smriti-${variant.id}-ephemeral-auth`, fetch: deps.fetch as never }))
      : new DevAuthClient({ baseUrl: env.API_BASE_URL, fetch: withDevLinkFlag(deps.fetch), store, clock: deps.clock });
  const api = createMobileApiClient({
    baseUrl: env.API_BASE_URL,
    fetch: deps.fetch,
    getAccessToken: () => auth.getAccessToken(),
    variant: variant.id,
    platform: deps.platform,
    deviceId: deps.deviceId,
    ...(deps.appVersion ? { appVersion: deps.appVersion } : {}),
  });
  return {
    api,
    async signIn(dev, expectedUserId) {
      if (!deps.network.isOnline()) return 'offline';
      try {
        if (deps.google.kind === 'native' && auth instanceof SupabaseAuthClient && deps.oauthBrowser) {
          deps.oauthBrowser.ensureSecureCrypto();
          const r = await auth.googleOAuth({ redirectTo: `${variant.scheme}://auth/callback`, open: deps.oauthBrowser.open, link: false, ...(expectedUserId ? { expectedUserId } : {}) });
          if (r.status === 'cancelled') return 'cancelled';
          return r.status === 'signed_in' ? 'ok' : 'error';
        }
        const credential = await deps.google.signIn(await createNonce(deps.crypto), dev);
        if (!credential) return 'cancelled';
        await auth.signInWithIdToken(credential);
        return 'ok';
      } catch (err) {
        return err instanceof AuthError && err.code === 'network' ? 'offline' : 'error';
      }
    },
    async signInApple() {
      if (!deps.network.isOnline()) return { outcome: 'offline', authorizationCode: null };
      try {
        const credential = await deps.apple.signIn(await createNonce(deps.crypto));
        if (!credential) return { outcome: 'cancelled', authorizationCode: null };
        await auth.signInWithIdToken(credential);
        return { outcome: 'ok', authorizationCode: credential.authorizationCode ?? null };
      } catch (err) {
        return { outcome: err instanceof AuthError && err.code === 'network' ? 'offline' : 'error', authorizationCode: null };
      }
    },
    async userId() {
      return (await auth.getSession().catch(() => null))?.user.id ?? null;
    },
    async signOut() {
      await auth.signOut({ scope: 'local' }).catch(() => undefined);
    },
  };
}
