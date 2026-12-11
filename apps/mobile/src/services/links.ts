/**
 * Where a notification's or widget's deep link opens in this app. Server pushes carry paths from
 * apps/api services/notify.py (`/pro`, `/garden`, `/exports/{id}`, `/duel/{code}`, ...; older
 * pushes may still carry `/books/{id}`); local habit
 * reminders carry the paths app-core plans; plan items carry app-core `planItemDeepLink` paths
 * (NTF-10). The query is kept (`/lesson/{id}?mode=quick_revision`, `/review?topic=…`,
 * `/parent?learner=…`). Links to screens the app does not have land on Learn.
 */
const KNOWN = ['/learn', '/practice', '/labs', '/me', '/memory', '/mocks', '/tutor', '/challenge', '/settings', '/paywall', '/plan', '/review', '/comeback', '/drill', '/parent', '/friends', '/exports', '/revival', '/downloads'];
// `/duel/{code}` and `/invite/{code}` have their own routes (app/duel, app/invite); `/live/{id}` is MOCK-03.
const PREFIXES = ['/lesson/', '/subject/', '/chapter/', '/lab/', '/mock/', '/live/', '/duel/', '/invite/'];

export function routeForLink(url: string | null): string {
  if (!url) return '/learn';
  let path = url;
  const scheme = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*(\/[^#]*)?/i.exec(url);
  if (scheme) path = scheme[1] ?? '/';
  const [bare = '/', query] = (path.split('#')[0] ?? '/').split('?');
  const q = query ? `?${query}` : '';
  // `/pro` is the paywall; `/pro/manage` (trial ending) and `/pro/fix` (billing issue) are about a
  // plan the learner already has, so they open Me, where Manage Pro and Restore purchases are.
  if (bare === '/pro') return '/paywall';
  if (bare.startsWith('/pro/')) return '/me';
  // export_ready: `/exports/{id}` (formerly `/books/{id}`) opens the exports list (ME-23).
  if (bare === '/exports' || bare.startsWith('/exports/') || bare.startsWith('/books/')) return '/exports';
  if (bare === '/garden') return '/me';
  // Guardian consent (auth §6.10, §6.11): `consent_decided`, `guardian_link_request`,
  // `parent_consent_needed` pushes and the guardian's `/guardian/{code}` link.
  const g = /^\/guardian\/(?:(requests|link-requests|link)\/)?([A-Za-z0-9-]+)$/.exec(bare);
  if (g) return g[1] === 'requests' ? `/consent/wait?id=${g[2]}` : g[1] === 'link-requests' ? `/consent/link-request?id=${g[2]}` : g[1] === 'link' ? `/consent/link-request?code=${g[2]}` : bare;
  if (PREFIXES.some((p) => bare.startsWith(p) && bare.length > p.length) || KNOWN.includes(bare)) return bare + q;
  return '/learn';
}
