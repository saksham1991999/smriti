import { describe, expect, it } from 'vitest';
import { RouteResolver } from '../src/navigation/routeResolver';

describe('RouteResolver', () => {
  const resolver = new RouteResolver();

  it('resolves schemes, query strings, guardian links and Pro gates', () => {
    expect(resolver.resolve('smriti-jee:///practice').route).toBe('/practice');
    expect(resolver.resolve('/lesson/topic?mode=quick_revision').route).toBe('/lesson/topic?mode=quick_revision');
    expect(resolver.resolve('/guardian/link/abc').route).toBe('/consent/link-request?code=abc');
    expect(resolver.resolve('/pro').kind).toBe('pro');
    expect(resolver.resolve('/pro?from=notification').route).toBe('/paywall');
    expect(resolver.resolve('/pro/manage').route).toBe('/me');
    expect(resolver.resolve('/pro/fix').route).toBe('/me');
    expect(resolver.resolve('/exports/report').requiresAuth).toBe(true);
    expect(resolver.resolve('/auth/callback?code=test#access_token=token').route).toBe('/sign-in?code=test#access_token=token');
  });

  it('preserves a variant prefix and classifies stale content and unknown routes', () => {
    expect(resolver.resolve('/jee/learn', { variantPrefix: 'jee' }).route).toBe('/learn');
    expect(resolver.resolve('/neet/practice?locale=hi').route).toBe('/practice?locale=hi');
    expect(resolver.resolve('/lesson/topic', { staleContent: true }).kind).toBe('staleContent');
    expect(resolver.resolve('/does-not-exist').route).toBe('/learn');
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
      expect(resolver.resolve(url)).toMatchObject({ route: '/sign-in', kind: 'authCallback', requiresAuth: false });
    }
    expect(resolver.resolve('smriti-jee://auth/callback?code=test#access_token=token').route).toBe('/sign-in?code=test#access_token=token');
    expect(resolver.resolve('https://smriti.app/auth/callback?code=test#access_token=token').route).toBe('/sign-in?code=test#access_token=token');
    expect(resolver.resolve('https://smriti.app/plan').route).toBe('/plan');
    expect(resolver.resolve('smriti-jee://practice').route).toBe('/practice');
  });

  it('classifies the friends hub as a known route that needs sign-in and a guardian', () => {
    expect(resolver.resolve('/friends')).toEqual({ route: '/friends', kind: 'known', requiresAuth: true, requiresGuardian: true });
  });
});
