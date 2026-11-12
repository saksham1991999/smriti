import { ApiError } from '@smriti/api-client';
import { AuthError, DevAuthClient, MemoryKeyValueStore, SupabaseAuthClient, createNonce, createSupabaseClientForProfile, type AuthClient, type AuthSession, type DevIdentity } from '@smriti/app-core';

import { withDevLinkFlag } from '../../auth/devLinkFetch';
import { createMobileApiClient, unwrap } from '../../services/api';
import type { SmritiApp } from '../../services/app';
import { emptyOnboarding, writeOnboarding, type OnboardingState } from '../../services/onboarding';
import { deviceLimits } from '../parent/limits';
import { parentSession } from '../parent/session';

/**
 * AUTH-25 profile switch on a shared phone (auth flow §6.11). The next profile's session is made
 * in memory first (a managed child's one-time token hash from the parent's account, or the
 * parent's own Google sign-in), so nothing on the phone changes until it exists. Then this
 * profile's queued progress is sent, its local data is wiped as on sign-out, the session is
 * adopted, and the next profile's progress comes from a full state pull. Switching needs the
 * internet; the API answers `reauth_required` when the parent's sign-in is older than 10 minutes.
 */

export type SwitchResult = 'ok' | 'cancelled' | 'offline' | 'reauth' | 'unsynced' | 'error';
export type SwitchTarget = { kind: 'child'; id: string } | { kind: 'parent'; dev?: DevIdentity };

interface HandOff {
  source: AuthClient;
  session: AuthSession;
}

/** The class picked on AUTH-26, by child id, on this phone only (the API keeps the age band). */
const CLASSES_KEY = 'profile.classes.v1';

async function classes(app: SmritiApp): Promise<Record<string, number>> {
  try {
    return JSON.parse((await app.deps.stores.kv.get(CLASSES_KEY)) ?? '{}') as Record<string, number>;
  } catch {
    return {};
  }
}

export async function rememberClass(app: SmritiApp, childId: string, schoolClass: number): Promise<void> {
  await app.deps.stores.kv.set(CLASSES_KEY, JSON.stringify({ ...(await classes(app)), [childId]: schoolClass }));
}

function supabaseConfig(app: SmritiApp) {
  const { env } = app.deps;
  return env.AUTH_MODE === 'supabase' && env.SUPABASE_URL && env.SUPABASE_ANON_KEY ? { url: env.SUPABASE_URL, anonKey: env.SUPABASE_ANON_KEY } : null;
}

/** A client whose session lives only in memory and never refreshes by itself (no shared refresh token). */
function memoryClient(app: SmritiApp) {
  const sb = supabaseConfig(app);
  const store = new MemoryKeyValueStore();
  if (sb) {
    const client = createSupabaseClientForProfile({
      ...sb,
      storage: store,
      storageKey: `smriti-${app.deps.variant.id}-handoff-auth`,
      autoRefreshToken: false,
      fetch: app.deps.fetch as never,
    });
    return { client, auth: new SupabaseAuthClient(client) };
  }
  return {
    client: null,
    auth: new DevAuthClient({
      baseUrl: app.deps.env.API_BASE_URL,
      fetch: withDevLinkFlag(app.deps.fetch),
      store,
      clock: app.deps.clock,
    }),
  };
}

/** `POST /v1/guardian/children/{id}/session` as the parent, then the token hash for a session. */
async function childHandOff(app: SmritiApp, childId: string): Promise<HandOff> {
  const { token_hash } = await unwrap(
    parentSession(app).api.POST('/v1/guardian/children/{child_id}/session', {
      params: { path: { child_id: childId } },
    }),
  );
  const { client, auth } = memoryClient(app);
  if (client) {
    const { data, error } = await client.auth.verifyOtp({ token_hash, type: 'email' });
    const s = data.session;
    if (error || !s) throw new AuthError('session_ended');
    return {
      source: auth,
      session: {
        accessToken: s.access_token,
        refreshToken: s.refresh_token,
        expiresAt: s.expires_at ?? null,
        user: { id: s.user.id, isAnonymous: Boolean(s.user.is_anonymous) },
      },
    };
  }
  // Locally the API stands in for verifyOtp (`POST /v1/dev/auth/verify-otp`).
  const res = await app.deps.fetch(`${app.deps.env.API_BASE_URL}/v1/dev/auth/verify-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ token_hash, type: 'email' }),
  });
  if (!res.ok) throw new AuthError(res.status === 401 ? 'session_ended' : 'unknown', undefined, res.status);
  const r = (await res.json()) as {
    access_token: string;
    refresh_token: string | null;
    expires_in: number;
    user: { id: string; is_anonymous?: boolean };
  };
  const session: AuthSession = {
    accessToken: r.access_token,
    refreshToken: r.refresh_token,
    expiresAt: Math.floor(app.now() / 1000) + r.expires_in,
    user: { id: r.user.id, isAnonymous: r.user.is_anonymous === true },
  };
  // `adoptSession` reads only `refreshSession()` from its source (app-core auth/dev.ts).
  return {
    source: { refreshSession: async () => session } as Partial<AuthClient> as AuthClient,
    session,
  };
}

/** The parent's own Google sign-in, in memory (an adult tile always asks for it, AUTH-25). */
async function parentHandOff(app: SmritiApp, dev?: DevIdentity): Promise<HandOff | 'cancelled'> {
  const { deps } = app;
  const { auth } = memoryClient(app);
  if (deps.google.kind === 'native' && auth instanceof SupabaseAuthClient && deps.oauthBrowser) {
    deps.oauthBrowser.ensureSecureCrypto();
    const r = await auth.googleOAuth({
      redirectTo: `${deps.variant.scheme}://auth/callback`,
      open: deps.oauthBrowser.open,
      link: false,
    });
    if (r.status === 'cancelled') return 'cancelled';
    if (r.status !== 'signed_in') throw new AuthError('unknown');
    return { source: auth, session: r.session };
  }
  const credential = await deps.google.signIn(await createNonce(deps.crypto), dev);
  if (!credential) return 'cancelled';
  return { source: auth, session: await auth.signInWithIdToken(credential) };
}

/** What the next profile's phone state starts as: Home when it has a buddy, else onboarding. */
async function seedFor(app: SmritiApp, session: AuthSession): Promise<OnboardingState> {
  const { deps } = app;
  const api = createMobileApiClient({
    baseUrl: deps.env.API_BASE_URL,
    fetch: deps.fetch,
    getAccessToken: async () => session.accessToken,
    variant: deps.variant.id,
    platform: deps.platform,
    deviceId: deps.deviceId,
    ...(deps.appVersion ? { appVersion: deps.appVersion } : {}),
  });
  const pet = (await unwrap(api.GET('/v1/pet')).catch(() => null))?.pet ?? null;
  const schoolClass = (await classes(app))[session.user.id] ?? null;
  const now = new Date(app.now()).toISOString();
  const base: OnboardingState = {
    ...emptyOnboarding(now),
    locale: app.ui.getState().locale,
    goals: schoolClass !== null ? ['school'] : [],
    schoolClass,
  };
  // ponytail: a profile with a buddy onboarded on some phone, so it opens Home. ENT-09 (restore) would ask what is missing.
  if (pet)
    return {
      ...base,
      step: 'done',
      pet: { species: pet.species, name: pet.name },
      seedPlanted: true,
      completedAt: now,
    };
  // A new managed child goes through onboarding, starting at Goal with School and the AUTH-26 class picked.
  return { ...base, step: schoolClass !== null ? 'goal' : 'welcome' };
}

function problem(err: unknown): SwitchResult {
  if (err instanceof ApiError) {
    if (err.code === 'reauth_required' || err.code === 'login_required' || err.status === 401) return 'reauth';
    return err.status === 0 || err.code === 'network_error' ? 'offline' : 'error';
  }
  if (err instanceof AuthError && err.code === 'network') return 'offline';
  return 'error';
}

export async function switchProfile(app: SmritiApp, target: SwitchTarget, profilesOnDevice: number): Promise<SwitchResult> {
  if (!app.deps.network.isOnline()) return 'offline';
  let handOff: HandOff;
  try {
    if (target.kind === 'child') handOff = await childHandOff(app, target.id);
    else {
      const r = await parentHandOff(app, target.dev);
      if (r === 'cancelled') return 'cancelled';
      // Only the grown-up linked on this phone opens the adult profile.
      const parentId = await parentSession(app).parentUserId();
      if (parentId && r.session.user.id !== parentId) return 'error';
      handOff = r;
    }
  } catch (err) {
    return problem(err);
  }
  await app.syncNow().catch(() => undefined);
  if ((await app.deps.stores.storage.outbox.count()) > 0) return 'unsynced';
  const seed = await seedFor(app, handOff.session);
  try {
    await app.switchProfile(handOff.source, handOff.session.user, async () => {
      await writeOnboarding(app.deps.stores.kv, seed);
      await deviceLimits(app).reset();
    });
  } catch (err) {
    return (await app.deps.stores.storage.outbox.count()) > 0 ? 'unsynced' : problem(err);
  }
  // Parent mode closes on a switch: the next person opens it with the gate (SET-13).
  const ps = parentSession(app);
  ps.exit();
  await ps.reload();
  void deviceLimits(app).refresh();
  app.track('child_profile_switched', { profiles_on_device: profilesOnDevice });
  return 'ok';
}
