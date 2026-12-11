import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { RouteResolver } from '../src/navigation/routeResolver';

// Route paths from the web router: `path: "..."` values and the gameRoute("...") calls.
const webRouter = readFileSync(fileURLToPath(new URL('../../../apps/web/src/router.tsx', import.meta.url)), 'utf8');
const webPaths = [...webRouter.matchAll(/(?:path:\s*|gameRoute\(\s*)["'`](\/[^"'`]*)["'`]/g)].map((m) => m[1] ?? '');

// A `$param` segment matches any one non-empty segment.
function isWebRoute(route: string): boolean {
  const [bare = ''] = route.split(/[?#]/);
  const segments = bare.split('/');
  return webPaths.some((pattern) => {
    const parts = pattern.split('/');
    return parts.length === segments.length
      && parts.every((part, i) => (part.startsWith('$') ? segments[i] !== '' : part === segments[i]));
  });
}

const SAMPLE_INPUTS = [
  '/learn', '/practice', '/labs', '/me', '/memory', '/mocks', '/tutor', '/challenge', '/settings', '/paywall',
  '/plan', '/review', '/comeback', '/drill', '/parent', '/friends', '/exports', '/downloads', '/welcome', '/login',
  '/focus', '/notification', '/times-up', '/lesson-complete', '/pro', '/pro/manage', '/pro/fix', '/pro/checkout',
  '/garden', '/books/abc', '/auth/callback?code=test#access_token=token', 'smriti-jee://auth/callback',
  '/guardian/ask', '/guardian/handoff', '/guardian/link', '/guardian/abc', '/guardian/link/abc',
  '/guardian/link-requests/abc', '/guardian/requests/abc', '/check/topic/abc', '/deck/abc', '/duel/abc',
  '/friends/inbox', '/invite/abc', '/labs/sim', '/learn/topic/geometry', '/lesson/topic?mode=quick_revision',
  '/me/settings', '/memory/palaces', '/onboarding/reminder', '/parent/child-1/report', '/pay/child/token',
  '/practice/mock/mock-1', '/practice/drill/topic-1', '/social/duel/abc', '/squad/abc', '/tutor/photo',
  '/does-not-exist',
];

describe('RouteResolver', () => {
  const resolver = new RouteResolver();

  it('resolves schemes, query strings, guardian links and Pro gates', () => {
    expect(resolver.resolve('smriti-jee:///practice').route).toBe('/practice');
    expect(resolver.resolve('/lesson/topic?mode=quick_revision').route).toBe('/lesson/topic?mode=quick_revision');
    expect(resolver.resolve('/guardian/link/abc').route).toBe('/guardian/link/abc');
    expect(resolver.resolve('/pro').kind).toBe('pro');
    expect(resolver.resolve('/pro?from=notification').route).toBe('/pro');
    expect(resolver.resolve('/pro/manage').route).toBe('/me');
    expect(resolver.resolve('/pro/fix').route).toBe('/me');
    expect(resolver.resolve('/exports/report').requiresAuth).toBe(true);
    expect(resolver.resolve('/auth/callback?code=test#access_token=token').route).toBe('/login?code=test#access_token=token');
  });

  it('preserves a variant prefix and classifies stale content and unknown routes', () => {
    expect(resolver.resolve('/jee/learn', { variantPrefix: 'jee' }).route).toBe('/learn');
    expect(resolver.resolve('/neet/practice?locale=hi').route).toBe('/practice?locale=hi');
    expect(resolver.resolve('/lesson/topic', { staleContent: true }).kind).toBe('staleContent');
    expect(resolver.resolve('/does-not-exist').route).toBe('/learn');
    expect(resolver.resolve('/downloads').kind).toBe('unknown');
  });

  it('maps mobile-named paths to the web routes that match them', () => {
    expect(resolver.resolve('/paywall').route).toBe('/pro');
    expect(resolver.resolve('/mocks').route).toBe('/practice/mocks');
    expect(resolver.resolve('/challenge').route).toBe('/practice/challenge');
    expect(resolver.resolve('/settings').route).toBe('/me/settings');
    expect(resolver.resolve('/memory').route).toBe('/memory/palaces');
    expect(resolver.resolve('/exports/abc').route).toBe('/me/exports');
    expect(resolver.resolve('/books/abc').route).toBe('/me/exports');
    expect(resolver.resolve('/pro/checkout').route).toBe('/pro');
    expect(resolver.resolve('/guardian/requests/abc').route).toBe('/guardian/link');
    expect(resolver.resolve('/guardian/link-requests/abc').route).toBe('/guardian/link-requests/abc');
  });

  it('requires sign-in for each alias that opens an authenticated web screen', () => {
    for (const path of ['/paywall', '/settings', '/memory', '/mocks', '/challenge']) {
      expect(resolver.resolve(path).requiresAuth, path).toBe(true);
    }
  });

  it('drops paths with no web screen so they resolve to Learn', () => {
    for (const path of ['/tutor', '/drill', '/comeback', '/downloads']) {
      expect(resolver.resolve(path)).toEqual({ route: '/learn', kind: 'unknown', requiresAuth: false, requiresGuardian: false });
    }
  });

  it('web route contract: keeps nested web routes for push and shared links (mobile does not open these)', () => {
    for (const path of [
      '/learn/topic/geometry', '/learn/chapter/algebra', '/practice/pyq', '/practice/mock/mock-1',
      '/practice/attempt/a/report', '/practice/drill/topic-1', '/practice/live/mock-1/leaderboard',
      '/memory/palaces/palace-1/walk', '/memory/insights', '/friends/inbox', '/tutor/photo',
      '/parent/child-1/report', '/pay/child/token', '/times-up', '/notification', '/deck/share', '/squad/code',
    ]) {
      expect(resolver.resolve(path).route).toBe(path);
    }
  });

  it('resolves the OAuth callback from the custom scheme and from https', () => {
    for (const url of ['smriti-all://auth/callback', 'smriti-jee://auth/callback']) {
      expect(resolver.resolve(url)).toMatchObject({ route: '/login', kind: 'authCallback', requiresAuth: false });
    }
    expect(resolver.resolve('smriti-jee://auth/callback?code=test#access_token=token').route).toBe('/login?code=test#access_token=token');
    expect(resolver.resolve('https://smriti.app/auth/callback?code=test#access_token=token').route).toBe('/login?code=test#access_token=token');
    expect(resolver.resolve('https://smriti.app/plan').route).toBe('/plan');
    expect(resolver.resolve('smriti-jee://practice').route).toBe('/practice');
  });

  it('classifies the friends hub as a known route that needs sign-in and a guardian', () => {
    expect(resolver.resolve('/friends')).toEqual({ route: '/friends', kind: 'known', requiresAuth: true, requiresGuardian: true });
  });

  it('returns only paths that apps/web/src/router.tsx defines for the sample inputs', () => {
    for (const url of SAMPLE_INPUTS) {
      const { route } = resolver.resolve(url);
      expect(isWebRoute(route), `${url} -> ${route}`).toBe(true);
    }
  });
});
