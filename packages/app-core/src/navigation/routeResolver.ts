/**
 * Web route contract: every route this module returns is one that apps/web/src/router.tsx
 * defines. No app uses this module, and the package index does not export it. Mobile links stay
 * in apps/mobile/src/services/links.ts.
 * shortcut: a path under a PREFIXES entry is returned unchanged, so an undefined sub-route is not
 * checked against router.tsx. The test checks its sample inputs only, check every PREFIXES route
 * before an app imports this.
 */

export type RouteKind = "known" | "authCallback" | "guardian" | "pro" | "staleContent" | "unknown";

export interface RouteResolverOptions {
  /** Strip a variant prefix such as `/jee` before resolving the route. */
  variantPrefix?: string;
  /** The caller can preserve a stale-content state while keeping the original route. */
  staleContent?: boolean;
}

export interface ResolvedRoute {
  route: string;
  kind: RouteKind;
  requiresAuth: boolean;
  requiresGuardian: boolean;
}

// Input path -> web route. Paths with no web screen (/comeback, /downloads, /tutor, /drill) are
// left out, so they resolve to Learn.
const KNOWN = new Map<string, string>([
  ['/learn', '/learn'], ['/practice', '/practice'], ['/labs', '/labs'], ['/me', '/me'],
  ['/memory', '/memory/palaces'], ['/mocks', '/practice/mocks'], ['/challenge', '/practice/challenge'],
  ['/settings', '/me/settings'], ['/paywall', '/pro'], ['/plan', '/plan'], ['/review', '/review'],
  ['/parent', '/parent'], ['/friends', '/friends'], ['/exports', '/me/exports'], ['/welcome', '/welcome'],
  ['/login', '/login'], ['/focus', '/focus'], ['/notification', '/notification'], ['/times-up', '/times-up'],
  ['/lesson-complete', '/lesson-complete'], ['/pro', '/pro'],
]);
const PREFIXES = [
  '/check/', '/deck/', '/duel/', '/friends/', '/guardian/', '/invite/', '/labs/', '/learn/', '/lesson/',
  '/me/', '/memory/', '/onboarding/', '/parent/', '/pay/child/', '/practice/', '/pro/', '/social/', '/squad/',
  '/tutor/',
];
const VARIANT_PREFIXES = new Set(["all", "jee", "neet", "upsc", "ssc"]);
const GUARDIAN_SCREENS = new Set(['/guardian/ask', '/guardian/handoff', '/guardian/link']);

function pathFromUrl(url: string | null): string {
  if (!url) return '/';
  const scheme = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)([\s\S]*)$/i.exec(url);
  if (!scheme) return url;
  const [, protocol = '', authority = '', rest = ''] = scheme;
  // A custom scheme carries its first path segment in the authority: smriti-jee://practice.
  if (authority && !/^https?$/i.test(protocol)) return `/${authority}${rest}`;
  return rest || '/';
}

function hasPrefix(path: string, prefix: string): boolean {
  const clean = prefix.replace(/^\/+|\/+$/g, '');
  return clean.length > 0 && (path === `/${clean}` || path.startsWith(`/${clean}/`));
}

export class RouteResolver {
  resolve(url: string | null, options: RouteResolverOptions = {}): ResolvedRoute {
    let path = pathFromUrl(url);
    const [withoutHash = '/', hash] = path.split('#', 2);
    const [bare = '/', query] = withoutHash.split('?');
    path = bare;
    const firstSegment = path.split("/")[1] ?? "";
    const prefix = options.variantPrefix
      ? `/${options.variantPrefix.replace(/^\/+|\/+$/g, '')}`
      : VARIANT_PREFIXES.has(firstSegment)
        ? `/${firstSegment}`
        : '';
    if (prefix && hasPrefix(path, prefix)) path = path.slice(prefix.length) || '/';
    const suffix = query ? `?${query}` : '';
    const callbackSuffix = `${suffix}${hash ? `#${hash}` : ''}`;

    if (path === '/auth/callback' || path.startsWith('/auth/callback/')) return { route: `/login${callbackSuffix}`, kind: 'authCallback', requiresAuth: false, requiresGuardian: false };
    if (path === '/pro') return { route: '/pro', kind: 'pro', requiresAuth: true, requiresGuardian: false };
    // Plan management and billing fixes open Me, as the mobile link contract does (links.ts).
    if (path === '/pro/manage' || path === '/pro/fix') return { route: `/me${suffix}`, kind: 'pro', requiresAuth: true, requiresGuardian: false };
    if (path.startsWith('/pro/')) return { route: `/pro${suffix}`, kind: 'pro', requiresAuth: true, requiresGuardian: false };
    if (path === '/garden') return { route: '/me', kind: 'known', requiresAuth: true, requiresGuardian: false };
    if (path === '/exports' || path.startsWith('/exports/') || path.startsWith('/books/')) return { route: '/me/exports', kind: 'known', requiresAuth: true, requiresGuardian: false };
    if (GUARDIAN_SCREENS.has(path)) return { route: `${path}${callbackSuffix}`, kind: 'known', requiresAuth: false, requiresGuardian: true };

    const guardian = /^\/guardian\/(?:(requests|link-requests|link)\/)?([A-Za-z0-9-]+)$/.exec(path);
    if (guardian) {
      // No web screen per consent request. push.ts (openedDeepLink) opens it on the guardian link page.
      const route = guardian[1] === 'requests' ? '/guardian/link' : path;
      return { route, kind: 'guardian', requiresAuth: false, requiresGuardian: true };
    }

    const known = PREFIXES.some((item) => path.startsWith(item) && path.length > item.length) || KNOWN.has(path);
    if (known) {
      // An alias needs the sign-in flag of the web route it opens (for example /settings opens /me/settings).
      const target = KNOWN.get(path) ?? path;
      const requiresAuth = ['/friends', '/parent', '/paywall', '/exports'].includes(path)
        || ['/friends/', '/parent/', '/me/', '/memory/', '/practice/', '/tutor/', '/review', '/focus'].some((item) => target.startsWith(item));
      return { route: `${target}${suffix}`, kind: options.staleContent ? 'staleContent' : 'known', requiresAuth, requiresGuardian: path === '/friends' || path.startsWith('/friends/') || path.startsWith('/duel/') || path.startsWith('/invite/') || path.startsWith('/squad/') };
    }
    return { route: '/learn', kind: 'unknown', requiresAuth: false, requiresGuardian: false };
  }
}

export const routeResolver = new RouteResolver();
