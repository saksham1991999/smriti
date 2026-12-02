import { webcrypto } from 'node:crypto';
import { parseClientEnv } from '@smriti/config';
import type { Fetch, HttpRequestInit, HttpResponse } from '@smriti/app-core';

import { NativeGoogleSignIn } from '../src/auth/providers';
import { json } from '../src/dev/fake-api/server';
import { SmritiApp } from '../src/services/app';
import { createTestApp } from './harness';

test('native Google conflict opens a separate PKCE session and merges the guest', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: webcrypto });
  const rig = createTestApp({ now: Date.now() });
  const identity = { email: 'native-merge@example.test', name: 'Learner' };
  const account = rig.fake.addLearner({ ...identity, birthYear: 2000 });
  const tokens = new Map<string, string>();
  const toSupabase = async (response: HttpResponse) => {
    const body = await response.json() as { access_token: string; user: { id: string; is_anonymous: boolean }; expires_in: number; [key: string]: unknown };
    const [, claims, signature] = body.access_token.split('.');
    const accessToken = `${Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url')}.${claims}.${Buffer.from(signature ?? '').toString('base64url')}`;
    tokens.set(accessToken, body.access_token);
    return json(response.status, {
      ...body,
      access_token: accessToken,
      expires_at: Math.floor(Date.now() / 1000) + body.expires_in,
      user: { ...body.user, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' },
    });
  };
  const fetch: Fetch = async (url, init) => {
    if (!url.startsWith('https://auth.example.test')) {
      const headers = { ...init?.headers };
      const auth = headers.Authorization ?? headers.authorization;
      const original = auth ? tokens.get(auth.replace(/^Bearer /, '')) : undefined;
      if (original) { delete headers.authorization; headers.Authorization = `Bearer ${original}`; }
      return rig.fake.asFetch()(url, { ...init!, headers });
    }
    const endpoint = new URL(url);
    if (endpoint.pathname.endsWith('/signup')) return toSupabase(await rig.fake.asFetch()('http://fake.local/v1/dev/auth/anonymous', { method: 'POST', body: '{}' }));
    if (endpoint.pathname.endsWith('/user/identities/authorize')) return json(200, { url: 'https://google.example.test/link' });
    if (endpoint.searchParams.get('grant_type') === 'pkce') return toSupabase(await rig.fake.asFetch()('http://fake.local/v1/dev/auth/google', { method: 'POST', body: JSON.stringify(identity) }));
    if (endpoint.searchParams.get('grant_type') === 'refresh_token') return toSupabase(await rig.fake.asFetch()('http://fake.local/v1/dev/auth/refresh', { method: 'POST', body: init?.body } as HttpRequestInit));
    if (endpoint.pathname.endsWith('/user')) {
      const headers = init?.headers ?? {};
      const token = (headers.Authorization ?? headers.authorization ?? '').replace(/^Bearer /, '');
      const user = rig.fake.userByToken(tokens.get(token) ?? token);
      return user ? json(200, { id: user.id, is_anonymous: user.isAnonymous, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' }) : json(401, { code: 'session_not_found' });
    }
    return json(404, { code: 'not_found' });
  };
  let opened = 0;
  const app = new SmritiApp({
    ...rig.app.deps,
    env: parseClientEnv({ EXPO_PUBLIC_APP_ENV: 'test', EXPO_PUBLIC_AUTH_MODE: 'supabase', EXPO_PUBLIC_API_BASE_URL: 'http://fake.local', EXPO_PUBLIC_SUPABASE_URL: 'https://auth.example.test', EXPO_PUBLIC_SUPABASE_ANON_KEY: 'public-key' }),
    fetch,
    google: new NativeGoogleSignIn({ webClientId: 'test-client' }),
    oauthBrowser: {
      ensureSecureCrypto: () => undefined,
      open: async (_url, redirect) => ++opened === 1
        ? `${redirect}?error=access_denied&error_code=identity_already_exists`
        : `${redirect}?code=target-code`,
    },
  });
  try {
    await app.boot();
    await app.ensureSession();
    const guestId = (await app.auth.getSession())!.user.id;
    expect(await app.continueWithGoogle()).toEqual({ status: 'merge_needed' });
    expect((await app.auth.getSession())?.user.id).toBe(guestId);
    const outcome = await app.mergeGuestProgress();
    if (outcome.status === 'merge_pending') expect((await app.merge.recover()).status).toBe('done');
    else expect(outcome).toEqual({ status: 'restored' });
    expect((await app.auth.getSession())?.user.id).toBe(account.id);
    expect(opened).toBe(2);
  } finally {
    app.stop();
    rig.app.stop();
    if (descriptor) Object.defineProperty(globalThis, 'crypto', descriptor);
    else Reflect.deleteProperty(globalThis, 'crypto');
  }
});
