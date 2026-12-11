import { httpTransport, type Transport } from '@smriti/analytics';
import type { Fetch } from '@smriti/app-core';

/**
 * Product analytics batches to `EXPO_PUBLIC_ANALYTICS_URL` (the API's `POST /v1/analytics/events`),
 * the same transport as the web app. No URL: undefined, and the app keeps its no-op sender.
 *
 * What reaches this transport is already filtered by `AnalyticsClient` (packages/analytics): only
 * catalogue events, the props guard (no free text typed by students, no names, no ad ids), and
 * the minors policy (no product events for minors, attribution props stripped, nothing at all
 * before guardian consent when `minor.defer_sync_until_consent` is on). The headers carry only
 * the variant, platform, app version and the per-install id the API already gets.
 */
export function analyticsTransport(o: {
  url: string | undefined;
  variant: string;
  platform: string;
  deviceId: string;
  appVersion: string;
  /** The session's access token; the ingest route is per learner. */
  token: () => Promise<string | null>;
  /** The app's platform fetch, as every other device call uses. */
  fetch: Fetch;
}): Transport | undefined {
  if (!o.url) return undefined;
  return httpTransport({
    url: o.url,
    headers: () => ({ 'X-App-Variant': o.variant, 'X-Platform': o.platform, 'X-App-Version': o.appVersion, 'X-Device-Id': o.deviceId }),
    fetch: async (url, init) => {
      const token = await o.token().catch(() => null);
      // No session yet (offline first launch): keep the batch; the client retries with backoff.
      if (!token) throw new Error('analytics no_session');
      const res = await o.fetch(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } });
      return { ok: res.ok, status: res.status };
    },
  });
}
