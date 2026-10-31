import { realScheduler, type Fetch, type HttpRequestInit } from '@smriti/app-core';
import Constants from 'expo-constants';
import * as WebBrowser from 'expo-web-browser';
import { fetch as expoFetch } from 'expo/fetch';
import { Platform } from 'react-native';

import { DevGoogleSignIn, ExpoAppleSignIn, NativeGoogleSignIn, noApple } from '../auth/providers';
import { ContentDownloads } from '../content/downloads';
import { ContentRepo } from '../content/repo';
import { runDemo } from '../dev/demo';
import { FakeApiServer } from '../dev/fake-api/server';
import { readClientEnv, readSwitches } from '../env';
import { defaultFlags, getVariant } from '@smriti/config';
import { deviceBundleFiles } from '../platform/bundleFiles';
import { ensureSecurePkceCrypto, expoCrypto } from '../platform/crypto';
import { expoPhotoSource } from '../platform/photos';
import { deviceSimFiles } from '../platform/simFiles';
import { installDeviceId } from '../platform/deviceId';
import { NetInfoNetwork, onForeground } from '../platform/network';
import { ExpoNotifier, MemoryNotifier } from '../platform/notifications';
import { openProfileStores } from '../platform/profileDb';
import { seedPacks } from '../seed/generated';
import { SmritiApp } from './app';

let singleton: Promise<SmritiApp> | null = null;

/** The device's IANA time zone (the outbox envelope's `tz`, read at each event). */
export function deviceTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';
  } catch {
    return 'Asia/Kolkata';
  }
}

const platformFetch: Fetch = (url: string, init?: HttpRequestInit) =>
  fetch(url, init as RequestInit).then((r) => ({
    status: r.status,
    ok: r.ok,
    json: () => r.json() as Promise<unknown>,
    text: () => r.text(),
    headers: { get: (n: string) => r.headers.get(n) },
  }));

/** Builds the app for this device and boots it (once). */
export function getDeviceApp(): Promise<SmritiApp> {
  if (!singleton) singleton = createDeviceApp();
  return singleton;
}

/** Tests render the real routes on a test-built app (in-memory storage and the dev fake API). */
export function provideAppForTests(app: SmritiApp | null): void {
  singleton = app ? Promise.resolve(app) : null;
}

async function createDeviceApp(): Promise<SmritiApp> {
  const extraVariant = (Constants.expoConfig?.extra as { variantId?: string } | undefined)?.variantId;
  const env = readClientEnv();
  const variant = getVariant(process.env.EXPO_PUBLIC_APP_VARIANT ?? extraVariant ?? env.APP_VARIANT);
  const switches = readSwitches(env);
  // Every build talks to apps/api (EXPO_PUBLIC_API_BASE_URL). The in-app fake is for Jest and for
  // demos with no API at all, and only with EXPO_PUBLIC_FAKE_API=1 in local/test.
  const useFake = switches.fakeApi;
  // The in-app fake has its own webhook value (it is not the API's); FakeBilling sends it.
  const fakeWebhookAuth = 'fake-in-app-revenuecat';
  const fake = useFake ? new FakeApiServer({ revenuecatWebhookAuth: fakeWebhookAuth }) : null;
  const network = new NetInfoNetwork();
  network.start();
  const stores = await openProfileStores(variant.id);
  const deviceId = await installDeviceId(stores.kv, expoCrypto);
  const content = new ContentRepo(seedPacks);
  // Bundles and manifests live under `{CDN}/c/` (TRD §8). No CDN in the build: no downloads.
  const downloads = new ContentDownloads({
    repo: content,
    storage: stores.storage,
    files: deviceBundleFiles(),
    fetch: platformFetch,
    crypto: expoCrypto,
    clock: () => Date.now(),
    contentBaseUrl: env.CDN_BASE_URL ? `${env.CDN_BASE_URL.replace(/\/$/, '')}/c` : '',
    limitBytes: defaultFlags.get('content.cache_limit_mb') * 1024 * 1024,
    isOnline: () => network.isOnline(),
  });
  const app = new SmritiApp({
    env: useFake ? { ...env, AUTH_MODE: 'dev', API_BASE_URL: 'http://fake.local' } : env,
    variant,
    switches: useFake ? { ...switches, billing: 'fake', googleSignIn: 'dev', devRevenueCatWebhookAuth: fakeWebhookAuth } : switches,
    stores,
    deviceId,
    fetch: fake ? fake.asFetch() : platformFetch,
    network,
    crypto: expoCrypto,
    ...(Platform.OS === 'web' ? {} : { oauthBrowser: {
      ensureSecureCrypto: ensureSecurePkceCrypto,
      async open(url: string, redirectTo: string) {
        const result = await WebBrowser.openAuthSessionAsync(url, redirectTo, { preferEphemeralSession: true });
        return result.type === 'success' ? result.url : null;
      },
    } }),
    clock: () => Date.now(),
    scheduler: realScheduler,
    timeZone: deviceTimeZone,
    notifier: Platform.OS === 'web' ? new MemoryNotifier() : new ExpoNotifier(),
    google:
      switches.googleSignIn === 'native' && !useFake
        ? new NativeGoogleSignIn({ webClientId: env.GOOGLE_WEB_CLIENT_ID, iosClientId: env.GOOGLE_IOS_CLIENT_ID })
        : new DevGoogleSignIn(),
    apple: Platform.OS === 'ios' ? new ExpoAppleSignIn() : noApple,
    content,
    platform: Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'web',
    appVersion: Constants.expoConfig?.version ?? '1.0.0',
    ...(fake ? {} : { streamFetch: streamingFetch }),
    photos: expoPhotoSource,
    photoUploadFetch: (url, init) => expoFetch(url, init) as unknown as Promise<Response>,
    simFiles: deviceSimFiles(),
    downloads,
    connection: network,
  });
  await app.boot();
  downloads.setLimitBytes(app.flags.get('content.cache_limit_mb') * 1024 * 1024);
  // Earlier downloads become readable again; lessons fall back to "Needs internet" until then.
  void downloads.hydrate(['en', 'hi'], app.examProfileId()).catch(() => 0);
  // DEV ONLY: design-review demo states on the fake API (`?demo=` on the web preview).
  if (fake && Platform.OS === 'web' && typeof window !== 'undefined' && window.location.search) await runDemo(app, fake, window.location.search);
  onForeground(() => {
    void app.ensureSession();
    void app.sync.flush();
    void app.refreshReminders();
  });
  return app;
}

/** `expo/fetch` streams response bodies on iOS, Android and web (the tutor's server-sent events). */
async function streamingFetch(req: Request): Promise<Response> {
  const headers: Record<string, string> = {};
  req.headers.forEach((v, k) => {
    headers[k] = v;
  });
  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.text();
  return (await expoFetch(req.url, { method: req.method, headers, ...(body ? { body } : {}) })) as unknown as Response;
}
