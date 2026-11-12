import { createClient, type AuthChangeEvent, type Session, type SupabaseClient } from '@supabase/supabase-js';

import type { KeyValueStore } from '../storage/types';
import {
  AuthError,
  decodeJwtClaims,
  type AuthClient,
  type AuthErrorCode,
  type AuthEvent,
  type AuthSession,
  type AuthUser,
  type IdTokenCredential,
  type LinkResult,
} from './types';

type SupabaseAuth = Pick<
  SupabaseClient['auth'],
  'getSession' | 'getUser' | 'signInAnonymously' | 'linkIdentity' | 'signInWithIdToken' | 'signInWithOAuth' | 'exchangeCodeForSession' | 'setSession' | 'refreshSession' | 'signOut' | 'onAuthStateChange'
>;

function toSession(s: Session | null | undefined): AuthSession | null {
  if (!s) return null;
  return {
    accessToken: s.access_token,
    refreshToken: s.refresh_token ?? null,
    expiresAt: s.expires_at ?? null,
    user: { id: s.user.id, isAnonymous: Boolean(s.user.is_anonymous) },
  };
}

/** Maps Supabase Auth error codes to our fixed list. */
export function mapSupabaseError(err: { code?: string | undefined; status?: number | undefined; message?: string; name?: string }): AuthError {
  const code = err.code ?? '';
  const byCode: Record<string, AuthErrorCode> = {
    identity_already_exists: 'identity_already_exists',
    over_request_rate_limit: 'rate_limited',
    over_email_send_rate_limit: 'rate_limited',
    refresh_token_not_found: 'session_ended',
    refresh_token_already_used: 'session_ended',
    session_expired: 'session_ended',
    session_not_found: 'session_ended',
    user_banned: 'user_banned',
    bad_jwt: 'session_ended',
    invalid_credentials: 'invalid_credentials',
  };
  let mapped: AuthErrorCode = byCode[code] ?? 'unknown';
  if (mapped === 'unknown') {
    if (err.name === 'AuthRetryableFetchError' || err.status === 0) mapped = 'network';
    else if (/nonce/i.test(err.message ?? '')) mapped = 'nonce_mismatch';
    else if (err.status === 429) mapped = 'rate_limited';
  }
  return new AuthError(mapped, code || err.message, err.status);
}

const EVENT_MAP: Partial<Record<AuthChangeEvent, AuthEvent>> = {
  SIGNED_IN: 'SIGNED_IN',
  SIGNED_OUT: 'SIGNED_OUT',
  TOKEN_REFRESHED: 'TOKEN_REFRESHED',
  USER_UPDATED: 'USER_UPDATED',
  INITIAL_SESSION: 'SIGNED_IN',
};

/**
 * `AuthClient` on Supabase Auth: anonymous sign-in, `linkIdentity` with an ID token and raw
 * nonce (manual linking on in the project), `signInWithIdToken`, refresh and sign-out (TRD §6).
 */
export class SupabaseAuthClient implements AuthClient {
  private readonly auth: SupabaseAuth;

  constructor(client: Pick<SupabaseClient, 'auth'>) {
    this.auth = client.auth;
  }

  async getSession() {
    const { data, error } = await this.auth.getSession();
    if (error) throw mapSupabaseError(error);
    return toSession(data.session);
  }

  async getAccessToken() {
    return (await this.getSession())?.accessToken ?? null;
  }

  async reloadSession() {
    return this.getSession();
  }

  async signInAnonymously(opts: { captchaToken?: string } = {}) {
    const { data, error } = await this.auth.signInAnonymously(
      opts.captchaToken ? { options: { captchaToken: opts.captchaToken } } : undefined,
    );
    if (error) throw mapSupabaseError(error);
    const s = toSession(data.session);
    if (!s) throw new AuthError('unknown', 'no session');
    return s;
  }

  async linkIdentity(c: IdTokenCredential): Promise<LinkResult> {
    const { data, error } = await this.auth.linkIdentity({
      provider: c.provider,
      token: c.idToken,
      nonce: c.nonce,
      ...(c.accessToken ? { access_token: c.accessToken } : {}),
    });
    if (error) {
      const mapped = mapSupabaseError(error);
      if (mapped.code === 'identity_already_exists') return { status: 'identity_already_exists' };
      throw mapped;
    }
    // Refresh so the JWT carries is_anonymous = false (auth flow §6.3).
    const refreshed = await this.refreshSession();
    const s = refreshed ?? toSession(data.session);
    if (!s) throw new AuthError('unknown', 'no session after link');
    return { status: 'linked', session: s };
  }

  async signInWithIdToken(c: IdTokenCredential) {
    const { data, error } = await this.auth.signInWithIdToken({
      provider: c.provider,
      token: c.idToken,
      nonce: c.nonce,
      ...(c.accessToken ? { access_token: c.accessToken } : {}),
    });
    if (error) throw mapSupabaseError(error);
    const s = toSession(data.session);
    if (!s) throw new AuthError('unknown', 'no session');
    return s;
  }

  async adoptSession(source: AuthClient, expected: AuthUser): Promise<AuthSession> {
    if (source === this) throw new AuthError('invalid_credentials', 'separate session required');
    const candidate = await source.refreshSession();
    if (!candidate) throw new AuthError('session_ended');
    if (candidate.user.id !== expected.id || candidate.user.isAnonymous !== expected.isAnonymous) {
      throw new AuthError('invalid_credentials', 'account did not match');
    }
    // Do not let setSession refresh an expired token into a different account before
    // checking its owner. The separate client must refresh its session first.
    const exp = decodeJwtClaims(candidate.accessToken)?.['exp'];
    if (!candidate.refreshToken || typeof exp !== 'number' || exp <= Date.now() / 1000 + 60) {
      throw new AuthError('session_ended');
    }
    const verified = await this.auth.getUser(candidate.accessToken);
    if (verified.error) throw mapSupabaseError(verified.error);
    if (verified.data.user?.id !== candidate.user.id || Boolean(verified.data.user.is_anonymous) !== candidate.user.isAnonymous) {
      throw new AuthError('invalid_credentials', 'account did not match');
    }
    if (exp <= Date.now() / 1000 + 60) throw new AuthError('session_ended');
    const previous = await this.getSession().catch((error: unknown) => {
      if (error instanceof AuthError && error.code === 'session_ended') return null;
      throw error;
    });
    const result = await this.auth.setSession({ access_token: candidate.accessToken, refresh_token: candidate.refreshToken });
    if (result.error) throw mapSupabaseError(result.error);
    const session = toSession(result.data.session);
    if (!session || session.user.id !== candidate.user.id || session.user.isAnonymous !== candidate.user.isAnonymous) {
      if (previous?.refreshToken) {
        const restored = await this.auth.setSession({ access_token: previous.accessToken, refresh_token: previous.refreshToken });
        if (restored.error) {
          await this.auth.signOut({ scope: 'local' });
          throw mapSupabaseError(restored.error);
        }
      } else {
        await this.auth.signOut({ scope: 'local' });
      }
      throw new AuthError('invalid_credentials', 'account did not match');
    }
    return session;
  }

  /** OAuth through a system browser. The SDK stores the PKCE verifier in this profile's storage. */
  async googleOAuth(options: {
    redirectTo: string;
    open: (url: string, redirectTo: string) => Promise<string | null>;
    link: boolean;
    expectedUserId?: string;
  }): Promise<{ status: 'cancelled' | 'identity_already_exists' } | { status: 'signed_in'; session: AuthSession }> {
    const previous = await this.getSession();
    if ((options.link || options.expectedUserId) && (!previous?.refreshToken || (options.expectedUserId && previous.user.id !== options.expectedUserId))) {
      throw new AuthError('session_ended', 'session required');
    }
    const authOptions = { redirectTo: options.redirectTo, skipBrowserRedirect: true, queryParams: { prompt: 'select_account' } };
    const result = options.link
      ? await this.auth.linkIdentity({ provider: 'google', options: authOptions })
      : await this.auth.signInWithOAuth({ provider: 'google', options: authOptions });
    if (result.error) {
      const error = mapSupabaseError(result.error);
      if (error.code === 'identity_already_exists') return { status: 'identity_already_exists' };
      throw error;
    }
    if (!result.data.url) throw new AuthError('unknown', 'missing authorization URL');
    const callback = await options.open(result.data.url, options.redirectTo);
    if (!callback) return { status: 'cancelled' };
    const suffix = callback.slice(options.redirectTo.length);
    if (!callback.startsWith(options.redirectTo) || (!suffix.startsWith('?') && !suffix.startsWith('#')) || suffix.indexOf('#') !== suffix.lastIndexOf('#')) {
      throw new AuthError('unknown', 'invalid OAuth redirect');
    }
    const parse = (input: string) => {
      const params = new Map<string, string[]>();
      for (const item of input.split('&')) {
        const [key, ...value] = item.split('=');
        const name = decodeURIComponent((key ?? '').replace(/\+/g, ' '));
        const decoded = decodeURIComponent(value.join('=').replace(/\+/g, ' '));
        params.set(name, [...(params.get(name) ?? []), decoded]);
      }
      return params;
    };
    let params: Map<string, string[]>;
    let fragment: Map<string, string[]>;
    try {
      const [query, hash] = suffix.split('#');
      params = parse(query?.startsWith('?') ? query.slice(1) : '');
      fragment = parse(hash ?? '');
    } catch { throw new AuthError('unknown', 'invalid OAuth response'); }
    const codes = params.get('code') ?? [];
    const errors = [...(params.get('error_code') ?? []), ...(fragment.get('error_code') ?? [])];
    if (!fragment.has('code') && errors.length && errors.every((code) => code === 'identity_already_exists') && !codes.length) return { status: 'identity_already_exists' };
    if (errors.length || params.has('error') || fragment.has('error') || fragment.has('code') || suffix.includes('#') || codes.length !== 1 || !codes[0]) throw new AuthError('unknown', 'invalid OAuth response');
    const exchanged = await this.auth.exchangeCodeForSession(codes[0], result.data.flowId ? { flowId: result.data.flowId } : undefined);
    if (exchanged.error) throw mapSupabaseError(exchanged.error);
    const session = toSession(exchanged.data.session);
    if (!session) throw new AuthError('unknown', 'no session after OAuth');
    const requiredId = options.link ? previous?.user.id : options.expectedUserId;
    if (requiredId && (session.user.id !== requiredId || session.user.isAnonymous)) {
      const restored = await this.auth.setSession({ access_token: previous!.accessToken, refresh_token: previous!.refreshToken! });
      if (restored.error) {
        await this.auth.signOut({ scope: 'local' });
        throw mapSupabaseError(restored.error);
      }
      throw new AuthError('invalid_credentials', 'account did not match');
    }
    return { status: 'signed_in', session };
  }

  async refreshSession() {
    const { data, error } = await this.auth.refreshSession();
    if (error) {
      const mapped = mapSupabaseError(error);
      // Never sign out for a network error (auth flow §6.9).
      if (mapped.code === 'network') return this.getSession();
      throw mapped;
    }
    return toSession(data.session);
  }

  async signOut(opts: { scope?: 'local' | 'global' } = {}) {
    const { error } = await this.auth.signOut({ scope: opts.scope ?? 'local' });
    if (error) throw mapSupabaseError(error);
  }

  onAuthStateChange(listener: (event: AuthEvent, session: AuthSession | null) => void) {
    const { data } = this.auth.onAuthStateChange((event, session) => {
      const mapped = EVENT_MAP[event];
      if (mapped) listener(mapped, toSession(session));
    });
    return () => data.subscription.unsubscribe();
  }
}

/** Adapts our `KeyValueStore` (encrypted MMKV, localStorage) to supabase-js's storage. */
export function supabaseStorageAdapter(store: KeyValueStore) {
  return {
    getItem: (key: string) => store.get(key),
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  };
}

type SupabaseFetch = NonNullable<NonNullable<NonNullable<Parameters<typeof createClient>[2]>['global']>['fetch']>;

/** Creates the Supabase client the app uses for one profile (its own storage key). */
/** The Supabase project to sign in with, or null when the app runs on dev auth. */
export function supabaseConfig(env: { AUTH_MODE?: string; SUPABASE_URL?: string | undefined; SUPABASE_ANON_KEY?: string | undefined }): { url: string; anonKey: string } | null {
  return env.AUTH_MODE === 'supabase' && env.SUPABASE_URL && env.SUPABASE_ANON_KEY ? { url: env.SUPABASE_URL, anonKey: env.SUPABASE_ANON_KEY } : null;
}

export function createSupabaseClientForProfile(opts: {
  url: string;
  anonKey: string;
  storage: KeyValueStore;
  storageKey: string;
  /** Web only: read `#access_token` from the OAuth redirect. */
  detectSessionInUrl?: boolean;
  /** Separate merge sessions are refreshed on demand until adopted by the primary client. */
  autoRefreshToken?: boolean;
  /** A custom fetch (tests, or a platform fetch with tracing headers). */
  fetch?: SupabaseFetch;
}): SupabaseClient {
  return createClient(opts.url, opts.anonKey, {
    ...(opts.fetch ? { global: { fetch: opts.fetch } } : {}),
    auth: {
      storage: supabaseStorageAdapter(opts.storage),
      storageKey: opts.storageKey,
      persistSession: true,
      autoRefreshToken: opts.autoRefreshToken ?? true,
      detectSessionInUrl: opts.detectSessionInUrl ?? false,
      flowType: 'pkce',
    },
  });
}
