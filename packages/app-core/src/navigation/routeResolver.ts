/** Platform-free deep-link resolution shared by native and web entry points. */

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

const KNOWN = new Set(['/learn', '/practice', '/labs', '/me', '/memory', '/mocks', '/tutor', '/challenge', '/settings', '/paywall', '/plan', '/review', '/comeback', '/drill', '/parent', '/friends', '/exports', '/downloads', '/welcome', '/login', '/focus', '/notification', '/times-up', '/lesson-complete', '/pro']);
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

    if (path === '/auth/callback' || path.startsWith('/auth/callback/')) return { route: `/sign-in${callbackSuffix}`, kind: 'authCallback', requiresAuth: false, requiresGuardian: false };
    if (path === '/pro') return { route: '/paywall', kind: 'pro', requiresAuth: true, requiresGuardian: false };
    // Plan management and billing fixes open Me, as the mobile link contract does (links.ts).
    if (path === '/pro/manage' || path === '/pro/fix') return { route: `/me${suffix}`, kind: 'pro', requiresAuth: true, requiresGuardian: false };
    if (path.startsWith('/pro/')) return { route: `/paywall${suffix}`, kind: 'pro', requiresAuth: true, requiresGuardian: false };
    if (path === '/garden') return { route: '/me', kind: 'known', requiresAuth: true, requiresGuardian: false };
    if (path === '/exports' || path.startsWith('/exports/') || path.startsWith('/books/')) return { route: '/exports', kind: 'known', requiresAuth: true, requiresGuardian: false };
    if (GUARDIAN_SCREENS.has(path)) return { route: `${path}${callbackSuffix}`, kind: 'known', requiresAuth: false, requiresGuardian: true };

    const guardian = /^\/guardian\/(?:(requests|link-requests|link)\/)?([A-Za-z0-9-]+)$/.exec(path);
    if (guardian) {
      const route = guardian[1] === 'requests' ? `/consent/wait?id=${guardian[2]}` : guardian[1] === 'link-requests' ? `/consent/link-request?id=${guardian[2]}` : guardian[1] === 'link' ? `/consent/link-request?code=${guardian[2]}` : path;
      return { route, kind: 'guardian', requiresAuth: false, requiresGuardian: true };
    }

    const known = PREFIXES.some((item) => path.startsWith(item) && path.length > item.length) || KNOWN.has(path);
    if (known) {
      const requiresAuth = ['/friends', '/parent', '/paywall', '/exports'].includes(path)
        || ['/friends/', '/parent/', '/me/', '/memory/', '/practice/', '/tutor/', '/review', '/focus', '/comeback'].some((item) => path.startsWith(item));
      return { route: `${path}${suffix}`, kind: options.staleContent ? 'staleContent' : 'known', requiresAuth, requiresGuardian: path === '/friends' || path.startsWith('/friends/') || path.startsWith('/duel/') || path.startsWith('/invite/') || path.startsWith('/squad/') };
    }
    return { route: '/learn', kind: 'unknown', requiresAuth: false, requiresGuardian: false };
  }
}

export const routeResolver = new RouteResolver();
