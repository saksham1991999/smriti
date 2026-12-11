import { AnalyticsClient, audienceFromAgeBand, type EventName, type EventProps, type Transport } from '@smriti/analytics';
import {
  AuthError,
  Outbox,
  SoftPromptBudget,
  SyncClient,
  SupabaseAuthClient,
  createAppStore,
  createIdGenerator,
  createNonce,
  decideSoftPrompt,
  decodeJwtClaims,
  defaultQuietHours,
  hydrateAppStore,
  isPro,
  lessonEndExtra,
  localDate,
  notifyConfigFromFlags,
  planLocalNotifications,
  priceValues,
  silentLogger,
  stageForPoints,
  nextStageAt,
  widgetSnapshot,
  unsyncedSummary,
  healthByMissedDays,
  type AppStore,
  type AuthClient,
  type AuthSession,
  type Clock,
  type CryptoLike,
  type DevIdentity,
  type IdTokenCredential,
  type Fetch,
  type KeyedBlobRow,
  type Json,
  type LessonEndExtra,
  type Logger,
  type Network,
  type NotifyAudience,
  type PlanStore,
  type ProfileSection,
  type Scheduler,
  type SyncEventPayloads,
  type SyncEventType,
  type SyncStateResponse,
  type StorageTables,
  type SnapshotSection,
} from '@smriti/app-core';
import { createFlags, defaultFlags, type ClientEnv, type Flags, type Variant } from '@smriti/config';
import { createI18n, type MessageKey, type MessageValues, type Translator } from '@smriti/i18n';
import type { EventEnvelope, LessonSummary } from '@smriti/lesson-core';
import { createStore, type StoreApi } from 'zustand/vanilla';

import { createAuthClient } from '../auth/client';
import type { AppleSignInProvider, GoogleSignInProvider } from '../auth/providers';
import { FakeBilling, RevenueCatBilling, type IntroEligibility } from '../billing/fake';
import type { BillingProvider, PurchaseResult } from '../billing/types';
import { CATALOGUE_SNAPSHOT, catalogueFromApi, type CatalogueExam } from '../content/catalogue';
import type { ContentDownloads } from '../content/downloads';
import type { ContentRepo } from '../content/repo';
import type { PhotoSource } from '../platform/photos';
import type { SimFiles } from './labs';
import { addPendingStrings } from '../i18n/pending';
import type { MobileSwitches } from '../env';
import { DEVICE_ID_KEY } from '../platform/deviceId';
import { applyNotificationPlan, type LocalNotifier } from '../platform/notifications';
import type { ProfileStores } from '../platform/profileDb';
import { NativeWidgetBridge, type WidgetBridge } from '../platform/widget';
import { ApiError, unwrap, type ApiClient } from '@smriti/api-client';
import { createMobileApiClient } from './api';
import { widgetData } from './widgetData';
import { createMobilePlanStore } from '../features/plan/store';
import { clearQueuedPhoto } from '../features/photodoubt/queue';
import { REVISIT_KEY } from '../features/roleplay/port';
import { notificationPreferences } from './notificationPrefs';
import { MobileMergeAccount } from './mergeAccount';
import { goalAnswer, toWireEnvelope } from './wire';
import {
  ageBandFrom,
  nextStep,
  readOnboarding,
  writeOnboarding,
  type OnboardingState,
  type OnboardingStep,
  type SelfLevel,
} from './onboarding';

export type ThemePref = 'system' | 'light' | 'dark';

export interface RemoteConfig {
  exams: CatalogueExam[];
  pricing: { intro_paise: number; monthly_paise: number };
  flags: Record<string, unknown>;
}

/** App UI state that is not server data: onboarding answers, preferences, prompts. */
export interface UiState {
  ready: boolean;
  onboarding: OnboardingState;
  locale: 'en' | 'hi';
  themePref: ThemePref;
  haptics: boolean;
  /** SET-08 Sounds: off mutes lesson narration and sounds. */
  sounds: boolean;
  /** SET-11: when "Help improve {brand}" was turned on (null while off or never set). */
  analyticsSince: string | null;
  /** ME-21: LRN-15 download preferences, shared by the chapter sheet and the downloads screen. */
  downloadWifiOnly: boolean;
  downloadBothLanguages: boolean;
  lessonsCompleted: number;
  config: RemoteConfig;
  /** The last sign-in result, for AUTH-06 and AUTH-08. */
  lastAuth: { kind: 'linked' | 'restored' | 'merge_needed' | 'guardian_merge'; at: string } | null;
  /** Purchase flow (PAY-08 confirming, PAY-09 welcome). */
  purchase: { status: 'idle' | 'confirming' | 'done' | 'pending' | 'failed' | 'cancelled'; code?: string };
  upsellsToday: { day: string; count: number };
  /** The lesson that just ended, for LES-08 (memory only). */
  lessonEnd: LessonEnd | null;
}

export interface LessonEnd {
  topicId: string;
  topicTitle: string;
  mode: 'deep_dive' | 'quick_revision' | 'onboarding';
  summary: LessonSummary;
  extra: LessonEndExtra;
  streakUp: boolean;
  stageUp: boolean;
  /** The next bite of the same topic, if there is one. */
  nextBiteId: string | null;
  nextBiteTitle: string | null;
}

export interface AppDeps {
  env: ClientEnv;
  variant: Variant;
  switches: MobileSwitches;
  stores: ProfileStores;
  fetch: Fetch;
  network: Network;
  crypto: CryptoLike;
  clock: Clock;
  scheduler: Scheduler;
  timeZone: () => string;
  notifier: LocalNotifier;
  google: GoogleSignInProvider;
  oauthBrowser?: { open(url: string, redirectTo: string): Promise<string | null>; ensureSecureCrypto(): void };
  apple: AppleSignInProvider;
  content: ContentRepo;
  platform: 'ios' | 'android' | 'web';
  billing?: BillingProvider;
  widget?: WidgetBridge;
  /** Per-install UUID (sync `device_id`), from `installDeviceId`. */
  deviceId: string;
  analyticsTransport?: Transport;
  logger?: Logger;
  appVersion?: string;
  /**
   * A fetch whose response body streams (`expo/fetch`), for server-sent events such as the tutor's
   * answer. Without it the tutor reads the stream once it closes (Jest and the in-app fake).
   */
  streamFetch?: (input: Request) => Promise<Response>;
  /** Camera and photo library for photo doubts; absent in Jest unless a fake is passed. */
  photos?: PhotoSource;
  /** Binary uploads use expo/fetch; the standard adapter is for JSON bodies. */
  photoUploadFetch?: (url: string, init: RequestInit) => Promise<Response>;
  /** Where downloaded sims live (expo-file-system on phones); null on web, where sims run from the CDN. */
  simFiles?: SimFiles | null;
  /** LRN-15 chapter downloads; absent when the build has no content CDN (and in most tests). */
  downloads?: ContentDownloads | null;
  /** The connection type, for "Wi-Fi only" downloads and LAB-03's mobile-data confirm. */
  connection?: { isCellular(): boolean };
}

/**
 * The API takes null for "declined" and "not now" (profile_rules); app-core's payload type has no
 * null yet (reported under "Contract changes"), so those values are cast.
 */
type OnboardingValue = SyncEventPayloads['onboarding_answer']['value'];

/**
 * The synced profile carries `settings` (written by `settings_changed` events); app-core's
 * `ProfileSection` type has no field for it yet (same "Contract changes" note), so it is read
 * through this one cast.
 */
export function profileSettings(profile: unknown): Record<string, unknown> {
  return (profile as { settings?: Record<string, unknown> } | null)?.settings ?? {};
}

const PREFS_KEY = 'prefs.v1';
type Prefs = Partial<Pick<UiState, 'themePref' | 'haptics' | 'sounds' | 'locale' | 'analyticsSince' | 'downloadWifiOnly' | 'downloadBothLanguages'>>;
const LESSONS_KEY = 'lessons.completed.v1';
const UPSELL_KEY = 'upsell.today.v1';
const LATEST_SEEN_KEY = 'clock.latest-seen.v1';
const PENDING_LINK_KEY = 'auth.pending-link.v1';
/** Set while a sign-out or profile switch owes this device a wipe (see `changeAccount`). */
const WIPE_KEY = 'profile.wipe-pending.v1';

/** A stored JSON row, or `fallback` when it is missing or corrupt: one bad row must not stop boot. */
function parseOr<T>(raw: string | null, fallback: T): T {
  if (raw === null) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** PRD §11 and R33/R38 until /v1/config answers: ₹1 for the first month, then ₹99/month. */
const DEFAULT_PRICING = { intro_paise: 100, monthly_paise: 9900 };

export type LinkOutcome =
  | { status: 'linked' }
  | { status: 'restored' }
  | { status: 'merge_needed' }
  | { status: 'merge_pending' }
  | { status: 'guardian_merge' }
  | { status: 'cancelled' }
  | { status: 'error'; code: string };

/**
 * The app's composition root: one per profile. Screens call these methods and read the stores;
 * the business rules themselves live in app-core and lesson-core (AGENTS.md: web and mobile parity).
 */
export class SmritiApp {
  readonly store: AppStore;
  readonly ui: StoreApi<UiState>;
  readonly auth: AuthClient;
  readonly outbox: Outbox;
  readonly sync: SyncClient;
  readonly merge: MobileMergeAccount;
  private purchasing: Promise<UiState['purchase']> | null = null;
  readonly softPrompt: SoftPromptBudget;
  readonly billing: BillingProvider;
  readonly analytics: AnalyticsClient;
  readonly widget: WidgetBridge;
  /** Typed REST client for non-sync calls (@smriti/api-client). */
  readonly api: ApiClient;
  /** UUIDv7 ids for client-made records (tutor message ids, idempotency). */
  readonly newId: () => string;
  private readonly retryKeys = new Map<string, string>();
  private latestSeen = 0;
  /** Today's plan (HOME-02, HOME-03), built in features/plan/store.ts. */
  readonly planStore: PlanStore;
  flags: Flags = defaultFlags;
  i18n: Translator;
  private readonly logger: Logger;
  private unsubs: (() => void)[] = [];
  private sessionPromise: Promise<void> | null = null;
  private flushTimer: unknown = null;
  private reminderPlan: Promise<number> = Promise.resolve(0);
  private linkFinalisation: Promise<void> | null = null;
  private linkRetryTimer: unknown = null;
  private stopped = false;
  private signingOut = false;
  private mergeCredential: IdTokenCredential | null = null;
  private mergeChoiceAvailable = false;
  /** The user whose guardian consent has the `account` scope (`GET /v1/guardian/consent`), as the API's ingest checks it. */
  private consentUserId: string | null = null;

  constructor(readonly deps: AppDeps) {
    this.logger = deps.logger ?? silentLogger;
    const { stores, env, variant } = deps;
    this.store = createAppStore();
    const now = new Date(deps.clock()).toISOString();
    this.ui = createStore<UiState>()(() => ({
      ready: false,
      onboarding: { ...emptyState(now) },
      locale: 'en',
      themePref: 'system',
      haptics: true,
      sounds: true,
      analyticsSince: null,
      downloadWifiOnly: true,
      downloadBothLanguages: false,
      lessonsCompleted: 0,
      config: { exams: CATALOGUE_SNAPSHOT, pricing: DEFAULT_PRICING, flags: {} },
      lastAuth: null,
      purchase: { status: 'idle' },
      upsellsToday: { day: '', count: 0 },
      lessonEnd: null,
    }));
    this.i18n = createI18n({ locale: 'en', brand: variant.appName.en });
    addPendingStrings(this.i18n);

    this.auth = createAuthClient(deps, { storage: stores.secure, storageKey: `smriti-${variant.id}-auth` });

    this.api = createMobileApiClient({
      baseUrl: env.API_BASE_URL,
      fetch: deps.fetch,
      getAccessToken: () => this.auth.getAccessToken(),
      variant: variant.id,
      platform: deps.platform,
      deviceId: deps.deviceId,
      ...(deps.appVersion ? { appVersion: deps.appVersion } : {}),
    });
    this.outbox = new Outbox({ crypto: deps.crypto, clock: deps.clock, timeZone: deps.timeZone });
    this.sync = new SyncClient({
      storage: stores.storage,
      fetch: deps.fetch,
      baseUrl: env.API_BASE_URL,
      network: deps.network,
      tokens: { getAccessToken: () => this.auth.getAccessToken(), refresh: async () => (await this.auth.refreshSession())?.accessToken ?? null },
      deviceId: deps.deviceId,
      variant: variant.id,
      scheduler: deps.scheduler,
      clock: deps.clock,
      logger: this.logger,
      headers: () => ({ 'X-App-Version': deps.appVersion ?? '1.0.0' }),
      onStateApplied: (state) => this.onServerState(state),
    });
    this.softPrompt = new SoftPromptBudget(stores.kv);
    this.widget =
      deps.widget ??
      new NativeWidgetBridge(stores.kv, () => ({
        t: (key, values) => this.t(key, values),
        scheme: variant.scheme,
        goalMinutes: this.store.getState().profile?.daily_goal_minutes ?? this.ui.getState().onboarding.dailyGoalMinutes ?? 10,
      }));
    this.billing =
      deps.billing ??
      (deps.switches.billing === 'fake'
        ? new FakeBilling({
            fetch: deps.fetch,
            baseUrl: env.API_BASE_URL,
            platform: deps.platform,
            products: variant.products,
            introEligibility: () => this.introEligibility(),
            ...(deps.switches.devRevenueCatWebhookAuth ? { devWebhookAuth: deps.switches.devRevenueCatWebhookAuth } : {}),
            clock: deps.clock,
          })
        : new RevenueCatBilling({
            apiKey: deps.platform === 'ios' ? deps.switches.revenuecatAppleKey : deps.switches.revenuecatGoogleKey,
            offeringId: variant.revenuecatOfferingId,
          }));
    const newId = createIdGenerator(deps.crypto, deps.clock);
    this.newId = newId;
    this.analytics = new AnalyticsClient({
      transport: deps.analyticsTransport ?? { send: async () => undefined },
      clock: deps.clock,
      newId,
      scheduler: deps.scheduler,
      policy: () => ({
        audience: audienceFromAgeBand(this.ageBand()),
        // SET-11 "Help improve": the profile's synced `analytics_opt_out`, the setting the API's ingest honours.
        productAnalyticsOptIn: profileSettings(this.store.getState().profile)['analytics_opt_out'] !== true,
        deferUntilConsent: this.flags.get('minor.defer_sync_until_consent') === true,
        // Only for the account the answer came from: a sign-out or switch never carries it over.
        guardianConsent: this.consentUserId !== null && this.consentUserId === this.store.getState().session.userId,
      }),
      context: () => ({
        exam_profile: this.examProfileId(),
        platform: deps.platform,
        app_variant: variant.id,
        app_version: deps.appVersion ?? '1.0.0',
        locale: this.ui.getState().locale,
        is_guest: this.store.getState().session.isGuest,
        tier: this.isPro() ? 'pro' : 'free',
      }),
    });
    this.merge = new MobileMergeAccount(this, async (failed) => {
      this.mergeCredential = null;
      this.mergeChoiceAvailable = false;
      await this.finishSignIn('restored');
      // Signed in, but the guest progress was not added: no "restored" notice.
      if (failed) this.ui.setState({ lastAuth: null });
    });
    this.planStore = createMobilePlanStore(this);
  }

  // ── Boot ──────────────────────────────────────────────────────────────────

  /** Local boot only (onboarding §4 rule 1: the splash never waits for the network). */
  async boot(): Promise<void> {
    this.stopped = false;
    // If secure storage is temporarily unavailable, keep local learning open but do not sync
    // until account recovery can confirm which session owns the outbox.
    const mergePending = await this.merge.hasPending().catch(() => true);
    if (mergePending) await this.sync.pause();
    const { kv, storage } = this.deps.stores;
    // A sign-out or profile switch that changed the account but did not finish its wipe (a crash, a
    // storage error): finish it before anything loads. If it fails again, sync stays paused so this
    // profile's outbox never reaches the new account.
    if (await kv.get(WIPE_KEY)) await this.wipeLocalProfile().catch(() => this.sync.pause());
    const nowIso = new Date(this.deps.clock()).toISOString();
    await hydrateAppStore(this.store, storage);
    const onboarding = await readOnboarding(kv, nowIso);
    if (!(await kv.get('onboarding.v1'))) await writeOnboarding(kv, onboarding);
    const prefs = parseOr<Prefs>(await kv.get(PREFS_KEY), {});
    const lessons = Number((await kv.get(LESSONS_KEY)) ?? '0');
    const upsell = parseOr<UiState['upsellsToday']>(await kv.get(UPSELL_KEY), { day: '', count: 0 });
    this.latestSeen = Math.max(Number((await kv.get(LATEST_SEEN_KEY)) ?? 0) || 0, this.deps.clock());
    await kv.set(LATEST_SEEN_KEY, String(this.latestSeen));
    const locale = onboarding.locale ?? prefs.locale ?? 'en';
    await this.i18n.setLocale(locale);
    const session = await this.auth.getSession().catch(() => null);
    this.store.getState().setSession({
      status: session ? (session.user.isAnonymous ? 'guest' : 'signed_in') : 'local_guest',
      userId: session?.user.id ?? null,
      isGuest: session ? session.user.isAnonymous : true,
    });
    this.ui.setState({
      ready: true,
      onboarding,
      locale,
      themePref: prefs.themePref ?? 'system',
      haptics: prefs.haptics ?? true,
      sounds: prefs.sounds ?? true,
      analyticsSince: prefs.analyticsSince ?? null,
      downloadWifiOnly: prefs.downloadWifiOnly ?? true,
      downloadBothLanguages: prefs.downloadBothLanguages ?? false,
      lessonsCompleted: Number.isFinite(lessons) ? lessons : 0,
      upsellsToday: upsell,
    });
    await notificationPreferences(this).init();
    this.ensureLocalSections();
    this.unsubs.push(this.sync.onStatus((s) => this.store.getState().setSyncStatus(s)));
    this.unsubs.push(
      this.deps.network.subscribe((online) => {
        if (online) {
          void this.ensureSession();
          if (this.ui.getState().onboarding.completedAt) void notificationPreferences(this).sync();
        }
      }),
    );
    this.sync.start();
    // Plan changes made offline are sent when the app is online again (docs/contracts/plan.md).
    this.unsubs.push(this.deps.network.subscribe((online) => {
      if (online) void this.planStore.getState().flushPendingChanges();
    }));
    if (mergePending) void this.merge.recover().catch(() => undefined);
    else void this.ensureSession();
    void this.loadConfig();
    if (onboarding.completedAt) {
      void this.refreshReminders();
      void this.registerDevice();
      void this.notificationOpened(null);
      void notificationPreferences(this).sync();
    }
  }

  stop(): void {
    this.stopped = true;
    this.merge.stop();
    this.sync.stop();
    for (const u of this.unsubs) u();
    this.unsubs = [];
    if (this.flushTimer !== null) this.deps.scheduler.clearTimeout(this.flushTimer);
    // Without this, scheduleFlush() never schedules again after the next boot.
    this.flushTimer = null;
    if (this.linkRetryTimer !== null) this.deps.scheduler.clearTimeout(this.linkRetryTimer);
    this.linkRetryTimer = null;
  }

  /** The anonymous session (TRD §6). Onboarding never waits for it; failures retry on reconnect. */
  ensureSession(): Promise<void> {
    if (this.signingOut) return Promise.resolve();
    if (!this.sessionPromise) {
      this.sessionPromise = (async () => {
        try {
          if (await this.merge.hasPending()) {
            void this.merge.recover().catch(() => undefined);
            return;
          }
          let session = await this.auth.getSession();
          if (!session) {
            if (!this.deps.network.isOnline()) return;
            session = await this.auth.signInAnonymously();
          }
          this.store.getState().setSession({
            status: session.user.isAnonymous ? 'guest' : 'signed_in',
            userId: session.user.id,
            isGuest: session.user.isAnonymous,
          });
          if (!session.user.isAnonymous) void this.finalisePendingLink(session);
          // Boot, reconnect and foreground all come here: the analytics policy's consent stays current.
          void this.refreshGuardianConsent();
          await this.sync.resume();
        } catch (err) {
          this.logger.warn('auth.anonymous_failed', { code: err instanceof AuthError ? err.code : 'unknown' });
        } finally {
          this.sessionPromise = null;
        }
      })();
    }
    return this.sessionPromise;
  }

  /** `GET /v1/config`: the live goal catalogue (R7), flags and pricing. Cached; never blocks. */
  async loadConfig(): Promise<void> {
    const prev = this.ui.getState().config;
    let next: RemoteConfig = prev;
    try {
      const body = await unwrap(this.api.GET('/v1/config'));
      // The individual monthly product for this platform and variant (PRD §11.2: family plans are
      // priced on their own); the intro product carries both prices.
      const mine = body.pricing.filter((p) => p.plan === 'individual' && p.period === 'month' && p.platform === this.deps.platform && (p.variant_id === this.deps.variant.id || p.variant_id === null));
      const intro = mine.find((p) => p.intro_price_paise !== null);
      const monthly = mine.find((p) => p.intro_price_paise === null) ?? intro;
      next = {
        ...next,
        flags: body.flags,
        pricing: {
          intro_paise: intro?.intro_price_paise ?? DEFAULT_PRICING.intro_paise,
          monthly_paise: monthly?.price_paise ?? DEFAULT_PRICING.monthly_paise,
        },
      };
      this.flags = createFlags(body.flags);
    } catch {
      /* offline or older server: keep the cached values */
    }
    try {
      const exams = catalogueFromApi(await unwrap(this.api.GET('/v1/catalog/exams')));
      if (exams.length) next = { ...next, exams };
    } catch {
      /* offline: keep the snapshot */
    }
    if (next !== prev) this.ui.setState({ config: next });
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  /** `{price}` and `{intro_price}` default to the `/v1/config` pricing; screens with an eligibility offer pass their own. */
  t = (key: MessageKey, values?: MessageValues): string =>
    this.i18n.t(key, { app_name: this.appName(), brand: this.appName(), ...priceValues(this.ui.getState().config.pricing), ...values });

  /** A language's own name ("English", "हिन्दी"): the catalogue's switch button names the other language. */
  languageName = (l: 'en' | 'hi'): string => this.i18n.i18n.t('learn:WEB-01.language_button', { lng: l === 'en' ? 'hi' : 'en' }) as string;

  /** WEB-01 and WEB-02 keys, cast by hand. The shared catalogue has them now, so callers can use `t`. */
  appName(): string {
    return this.deps.variant.appName[this.ui.getState().locale];
  }

  now(): number {
    return this.deps.clock();
  }

  today(): string {
    return localDate(this.deps.clock(), this.deps.timeZone());
  }

  /**
   * A readable name for a concept id the server sends without one (mock reports): the topic it
   * belongs to, from the content on this device; the id itself when the topic is not here.
   */
  conceptName(conceptId: string): string {
    const topics = this.deps.content.topics(this.ui.getState().locale, this.examProfileId());
    const topic = topics.filter((t) => conceptId === t.id || conceptId.startsWith(`${t.id}.`)).sort((a, b) => b.id.length - a.id.length)[0];
    return topic?.name ?? conceptId;
  }

  examProfileId(): string | null {
    const goals = this.ui.getState().onboarding.goals.filter((g) => g !== 'school' && g !== 'curious');
    return goals[0] ?? this.store.getState().profile?.exam_profile_ids[0] ?? this.deps.variant.examProfileIds[0] ?? null;
  }

  ageBand(): 'u10' | '10_12' | '13_17' | '18p' | null {
    return this.store.getState().profile?.age_band ?? ageBandFrom(this.ui.getState().onboarding, this.deps.clock());
  }

  isPro(): boolean {
    const clock = this.deps.clock();
    const online = this.deps.network.isOnline();
    if (online && this.latestSeen > clock) {
      // Online, the server's entitlement status decides; a time saved while the clock ran ahead is
      // corrected so it cannot lock out a paying student later.
      this.latestSeen = clock;
      void this.deps.stores.kv.set(LATEST_SEEN_KEY, String(clock)).catch(() => undefined);
    }
    // Offline, never earlier than a time this device has already seen: a clock set back does not extend Pro.
    this.latestSeen = Math.max(this.latestSeen, clock);
    return isPro(this.store.getState().entitlement, {
      now: online ? clock : this.latestSeen,
      online,
      offlineGraceDays: this.flags.get('billing.offline_grace_days'),
    });
  }

  isLittleLearner(): boolean {
    const c = this.ui.getState().onboarding.schoolClass;
    return c !== null && c <= 5;
  }

  track<N extends EventName>(name: N, props?: EventProps<N>): void {
    try {
      this.analytics.track(name, props);
    } catch {
      /* analytics never breaks the app */
    }
  }

  /** Appends one learning event in a transaction, then flushes soon. */
  async record<T extends SyncEventType>(type: T, payload: SyncEventPayloads[T], also?: (tx: StorageTables) => Promise<void>): Promise<void> {
    await this.deps.stores.storage.transaction(async (tx) => {
      await this.outbox.record(tx, type, payload);
      if (also) await also(tx);
    });
    this.scheduleFlush();
  }

  /** Lesson events from lesson-core's `LessonSession`, already in the sync envelope. */
  async recordEnvelope(event: EventEnvelope, also?: (tx: StorageTables) => Promise<void>): Promise<void> {
    const env = toWireEnvelope(event);
    await this.deps.stores.storage.transaction(async (tx) => {
      await tx.outbox.append({ event_id: env.event_id, type: env.type, payload: env.payload as never, occurred_at: env.occurred_at, tz: env.tz });
      if (also) await also(tx);
    });
    this.scheduleFlush();
  }

  private scheduleFlush() {
    if (this.flushTimer !== null) return;
    this.flushTimer = this.deps.scheduler.setTimeout(() => {
      this.flushTimer = null;
      void this.sync.flush();
    }, 250);
  }

  /** Flushes now and pulls state (tests and the "Saving…" chip). */
  async syncNow(): Promise<void> {
    if (this.flushTimer !== null) {
      this.deps.scheduler.clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    await this.ensureSession();
    await this.sync.flush();
    if (await this.auth.getAccessToken()) {
      try {
        await this.sync.pullState();
      } catch {
        /* offline: the next flush pulls */
      }
    }
  }

  private onServerState(state: SyncStateResponse) {
    this.store.getState().applyServerState(state, new Date(this.deps.clock()).toISOString());
    // Server sections replace local ones; keep the local pet until the server knows it.
    if (state.pet === null) this.ensureLocalSections();
    void this.refreshReminders();
    void this.writeWidget();
  }

  private async saveSection<K extends SnapshotSection>(key: K, value: unknown) {
    const row: KeyedBlobRow = { key, data: value as Json, updated_at: new Date(this.deps.clock()).toISOString() };
    await this.deps.stores.storage.profile_snapshot.put(row);
  }

  /** Local copies of the Home header sections before the first sync (offline first launch). */
  private ensureLocalSections() {
    const st = this.store.getState();
    const ob = this.ui.getState().onboarding;
    const patch: Partial<ReturnType<AppStore['getState']>> = {};
    if (!st.streak) patch.streak = { current: 0, longest: 0, today_qualified: false, freezes_equipped: 0, freezes_available: 0, rest_day: null, at_risk: false };
    if (!st.plant && ob.seedPlanted) patch.plant = { stage: 'seed', health: 'thriving', study_days: 0, next_stage_at: 1 };
    if (!st.pet && ob.pet) patch.pet = { species: ob.pet.species, name: ob.pet.name, mood: 80, energy: 80, state: 'happy' };
    if (!st.wallet) patch.wallet = { xp_total: 0, xp_today: 0, gems: 0 };
    if (!st.entitlement) patch.entitlement = { plan: 'free', pro_until: null };
    if (Object.keys(patch).length) this.store.setState(patch);
  }

  // ── Onboarding ────────────────────────────────────────────────────────────

  private async updateOnboarding(patch: Partial<OnboardingState>, advanceFrom?: OnboardingStep): Promise<OnboardingState> {
    const cur = this.ui.getState().onboarding;
    let next: OnboardingState = { ...cur, ...patch };
    if (advanceFrom) next = { ...next, step: nextStep(advanceFrom, next) };
    // The store first, before the await: an overlapping update builds on this one, not on `cur`.
    this.ui.setState({ onboarding: next });
    await writeOnboarding(this.deps.stores.kv, next);
    return next;
  }

  async chooseLocale(locale: 'en' | 'hi'): Promise<void> {
    await this.i18n.setLocale(locale);
    this.ui.setState({ locale });
    await this.savePrefs({ locale });
    await this.updateOnboarding({ locale }, 'welcome');
    await this.record('settings_changed', { key: 'content_locale', value: locale });
    this.track('onboarding_step_completed', { step: 'ONB-01' });
  }

  async setLocale(locale: 'en' | 'hi'): Promise<void> {
    await this.i18n.setLocale(locale);
    this.ui.setState({ locale });
    await this.savePrefs({ locale });
    await this.record('settings_changed', { key: 'content_locale', value: locale });
  }

  /** Skips Goal in a per-exam app with one exam profile (onboarding §5.1). */
  async skipGoalIfSingleProfile(): Promise<boolean> {
    const ids = this.deps.variant.examProfileIds;
    if (ids.length !== 1) return false;
    await this.updateOnboarding({ goals: [ids[0]!] }, 'goal');
    await this.record('onboarding_answer', { step: 'goal', value: [ids[0]!] });
    return true;
  }

  async answerGoal(goals: string[], schoolClass: number | null): Promise<OnboardingState> {
    const s = await this.updateOnboarding({ goals, schoolClass }, 'goal');
    await this.record('onboarding_answer', { step: 'goal', value: goalAnswer(goals) as OnboardingValue });
    if (schoolClass !== null) await this.record('onboarding_answer', { step: 'class', value: schoolClass });
    return s;
  }

  async answerBirthYear(year: number | 'declined'): Promise<OnboardingState> {
    const s = await this.updateOnboarding({ birthYear: year }, 'birth_year');
    await this.record('onboarding_answer', { step: 'birth_year', value: (year === 'declined' ? null : year) as OnboardingValue });
    return s;
  }

  async answerLevel(level: SelfLevel): Promise<OnboardingState> {
    const s = await this.updateOnboarding({ level }, 'level');
    await this.record('onboarding_answer', { step: 'level', value: level });
    return s;
  }

  async nameBuddy(species: 'cat' | 'dog', name: string): Promise<OnboardingState> {
    const s = await this.updateOnboarding({ pet: { species, name } }, 'buddy');
    this.store.setState({ pet: { species, name, mood: 80, energy: 80, state: 'happy' } });
    await this.saveSection('pet', this.store.getState().pet);
    await this.record('pet_named', { species, name });
    return s;
  }

  async plantSeed(): Promise<OnboardingState> {
    const s = await this.updateOnboarding({ seedPlanted: true }, 'seed');
    if (!this.store.getState().plant) this.store.setState({ plant: { stage: 'seed', health: 'thriving', study_days: 0, next_stage_at: 1 } });
    await this.saveSection('plant', this.store.getState().plant);
    await this.record('plant_seeded', {});
    return s;
  }

  async finishFirstLesson(result: OnboardingState['firstLesson']): Promise<OnboardingState> {
    return this.updateOnboarding({ firstLesson: result }, 'first_lesson');
  }

  async leaveFirstWin(): Promise<OnboardingState> {
    return this.updateOnboarding({}, 'first_win');
  }

  async setDailyGoal(minutes: number, inOnboarding: boolean): Promise<void> {
    if (inOnboarding) await this.updateOnboarding({ dailyGoalMinutes: minutes }, 'daily_goal');
    else await this.updateOnboarding({ dailyGoalMinutes: minutes });
    const profile = this.store.getState().profile;
    if (profile) this.store.getState().patch('profile', { daily_goal_minutes: minutes });
    await this.record('onboarding_answer', { step: 'daily_goal', value: minutes });
  }

  /** ONB-15: `time` is local HH:MM, or null for "Not now". Finishes onboarding. */
  async answerReminder(time: string | null): Promise<{ granted: boolean }> {
    let granted = false;
    if (time) granted = await this.deps.notifier.requestPermission();
    this.track('os_notification_result', { result: time ? (granted ? 'granted' : 'denied') : 'not_now' } as never);
    await this.updateOnboarding({ reminderAt: time && granted ? time : null, completedAt: new Date(this.deps.clock()).toISOString() }, 'reminder');
    await this.record('onboarding_answer', { step: 'reminder', value: (time && granted ? time : null) as OnboardingValue });
    await notificationPreferences(this).update(time && granted ? { reminder_enabled: true, daily_reminder_at: time } : { reminder_enabled: false });
    void this.registerDevice();
    return { granted };
  }

  // ── Lessons ───────────────────────────────────────────────────────────────

  /**
   * After LES-08 renders: the optimistic Home header (streak +1 on the first lesson of the day,
   * the plant's study day, XP) and the one extra prompt (R15). Server state replaces the
   * optimistic values on the next sync.
   */
  async completeLesson(summary: Pick<LessonSummary, 'xp'>, opts: { onboarding?: boolean } = {}): Promise<{ extra: LessonEndExtra; streakUp: boolean; stageUp: boolean }> {
    const st = this.store.getState();
    const streak = st.streak ?? { current: 0, longest: 0, today_qualified: false, freezes_equipped: 0, freezes_available: 0, rest_day: null, at_risk: false };
    const plant = st.plant ?? { stage: 'seed' as const, health: 'thriving' as const, study_days: 0, next_stage_at: 1 };
    const streakUp = !streak.today_qualified;
    let stageUp = false;
    if (streakUp) {
      const current = streak.current + 1;
      this.store.setState({ streak: { ...streak, current, longest: Math.max(streak.longest, current), today_qualified: true, at_risk: false } });
      const days = plant.study_days + 1;
      const stage = stageForPoints(days);
      stageUp = stage !== plant.stage;
      this.store.setState({ plant: { ...plant, study_days: days, stage, next_stage_at: nextStageAt(days) } });
    }
    const wallet = st.wallet ?? { xp_total: 0, xp_today: 0, gems: 0 };
    this.store.setState({ wallet: { ...wallet, xp_total: wallet.xp_total + summary.xp, xp_today: wallet.xp_today + summary.xp } });
    for (const k of ['streak', 'plant', 'wallet'] as const) await this.saveSection(k, this.store.getState()[k]);

    const lessonsCompleted = this.ui.getState().lessonsCompleted + 1;
    this.ui.setState({ lessonsCompleted });
    await this.deps.stores.kv.set(LESSONS_KEY, String(lessonsCompleted));
    this.scheduleFlush();
    void this.writeWidget();
    void this.refreshReminders();
    if (opts.onboarding) return { extra: 'none', streakUp, stageUp };

    const session = this.store.getState().session;
    const signedIn = session.status === 'signed_in';
    const decision = await this.softPrompt.read();
    const soft = decideSoftPrompt(decision, 'lesson_3', { now: this.deps.clock(), signedIn, managed: false, midActivity: false });
    const today = this.today();
    const upsells = this.ui.getState().upsellsToday;
    const extra = lessonEndExtra({
      lessonsCompleted,
      deferredOnboardingPending: false,
      isGuest: !signedIn,
      littleLearner: this.isLittleLearner(),
      ageBand: this.ageBand(),
      isPro: this.isPro(),
      softPromptAllowed: soft.show,
      daysSinceInstall: Math.floor((this.deps.clock() - Date.parse(this.ui.getState().onboarding.installedAt)) / 86_400_000),
      upsellsShownToday: upsells.day === today ? upsells.count : 0,
    });
    if (extra === 'soft_login') await this.softPrompt.tryShow('lesson_3', { now: this.deps.clock(), signedIn, managed: false, midActivity: false });
    if (extra === 'upsell') {
      const next = { day: today, count: (upsells.day === today ? upsells.count : 0) + 1 };
      this.ui.setState({ upsellsToday: next });
      await this.deps.stores.kv.set(UPSELL_KEY, JSON.stringify(next));
    }
    return { extra, streakUp, stageUp };
  }

  // ── Sign-in (AUTH-01, AUTH-04, AUTH-06, AUTH-08) ──────────────────────────

  /** [Later] on a soft login sheet (R29: two Laters pause pop-ups for 14 days). */
  async softLater(): Promise<void> {
    await this.softPrompt.later(this.deps.clock());
  }

  /** Links Google to the guest in place (no data moves), or restores an existing account. */
  async continueWithGoogle(dev?: DevIdentity, expectedUserId?: string): Promise<LinkOutcome> {
    if (this.deps.google.kind === 'native' && this.auth instanceof SupabaseAuthClient && this.deps.oauthBrowser) {
      try {
        this.deps.oauthBrowser.ensureSecureCrypto();
        await this.ensureSession();
        const session = await this.auth.getSession();
        const linking = Boolean(session?.user.isAnonymous);
        if (linking && session) await this.prepareLinkFinalisation(session.user.id);
        const result = await this.auth.googleOAuth({ redirectTo: `${this.deps.variant.scheme}://auth/callback`, open: this.deps.oauthBrowser.open, link: linking, ...(expectedUserId ? { expectedUserId } : {}) });
        if (result.status === 'cancelled') return { status: 'cancelled' };
        if (result.status === 'identity_already_exists') {
          this.mergeCredential = null;
          this.mergeChoiceAvailable = true;
          this.ui.setState({ lastAuth: { kind: 'merge_needed', at: new Date(this.deps.clock()).toISOString() } });
          return { status: 'merge_needed' };
        }
        return await this.finishSignIn(linking ? 'linked' : 'restored');
      } catch (err) {
        return { status: 'error', code: err instanceof AuthError ? err.code : 'unknown' };
      }
    }
    const nonce = await createNonce(this.deps.crypto);
    let credential;
    try {
      credential = await this.deps.google.signIn(nonce, dev);
    } catch (err) {
      return { status: 'error', code: err instanceof AuthError ? err.code : 'unknown' };
    }
    if (!credential) return { status: 'cancelled' };
    return this.finishIdToken(credential);
  }

  async continueWithApple(): Promise<LinkOutcome> {
    const nonce = await createNonce(this.deps.crypto);
    let credential: Awaited<ReturnType<AppDeps['apple']['signIn']>>;
    try {
      // The provider returns null only when the student closes the sheet; anything else is an error.
      credential = await this.deps.apple.signIn(nonce);
    } catch (error) {
      this.logger.warn('auth.apple_failed', { code: (error as { code?: string }).code ?? 'unknown' });
      return { status: 'error', code: 'apple_failed' };
    }
    if (!credential) return { status: 'cancelled' };
    return this.finishIdToken(credential);
  }

  private async finishIdToken(credential: Parameters<AuthClient['linkIdentity']>[0]): Promise<LinkOutcome> {
    try {
      await this.ensureSession();
      const session = await this.auth.getSession();
      let outcome: LinkOutcome;
      if (session?.user.isAnonymous) {
        await this.prepareLinkFinalisation(session.user.id);
        const r = await this.auth.linkIdentity(credential);
        if (r.status === 'identity_already_exists') {
          this.mergeCredential = credential;
          this.mergeChoiceAvailable = true;
          this.ui.setState({ lastAuth: { kind: 'merge_needed', at: new Date(this.deps.clock()).toISOString() } });
          return { status: 'merge_needed' };
        }
        outcome = { status: 'linked' };
      } else {
        await this.auth.signInWithIdToken(credential);
        outcome = { status: 'restored' };
      }
      return await this.finishSignIn(outcome.status === 'linked' ? 'linked' : 'restored');
    } catch (err) {
      return { status: 'error', code: err instanceof AuthError ? err.code : 'unknown' };
    }
  }

  /**
   * AUTH-33 "Saved to …": the account's sign-in provider and email, from the session token's claims
   * (`app_metadata.provider(s)` and `email`, as Supabase and dev auth mint them). `providers` is read
   * too: a guest linked in place can keep its first `provider`.
   */
  async linkedAccount(): Promise<{ provider: 'google' | 'apple' | 'email' | 'none'; email: string | null }> {
    const token = await this.auth.getAccessToken().catch(() => null);
    const claims = token ? decodeJwtClaims(token) : null;
    const meta = (claims?.['app_metadata'] ?? {}) as { provider?: unknown; providers?: unknown };
    const known = ['google', 'apple', 'email'] as const;
    const provider = [meta.provider, ...(Array.isArray(meta.providers) ? meta.providers : [])].find((p): p is (typeof known)[number] => known.includes(p as never)) ?? 'none';
    const email = claims?.['email'];
    return { provider, email: typeof email === 'string' && email ? email : null };
  }

  /** Add this guest's progress only after the learner confirms it belongs to this account. */
  async mergeGuestProgress(): Promise<LinkOutcome> {
    try {
      if (this.signingOut) return { status: 'error', code: 'session_ended' };
      if (!this.mergeChoiceAvailable && !(await this.merge.hasPending())) return { status: 'error', code: 'session_ended' };
      const result = await this.merge.begin(this.mergeCredential);
      if (result.status === 'cancelled') return { status: 'cancelled' };
      if (result.status === 'done') {
        this.mergeCredential = null;
        this.mergeChoiceAvailable = false;
        return { status: 'restored' };
      }
      if (result.status === 'guardian') return { status: 'guardian_merge' };
      if (result.status === 'failed') return { status: 'error', code: 'merge_failed' };
      return { status: 'merge_pending' };
    } catch (error) {
      if (await this.merge.hasPending().catch(() => false)) return { status: 'merge_pending' };
      return { status: 'error', code: error instanceof AuthError ? error.code : 'unknown' };
    }
  }

  async resolveGuardianMerge(convert: boolean): Promise<LinkOutcome> {
    try {
      if (convert) this.ui.setState({ lastAuth: null });
      const result = convert ? await this.merge.confirmGuardian() : await this.merge.cancelGuardian();
      if (result.status === 'done') return { status: 'restored' };
      if (result.status === 'failed') return { status: 'error', code: 'merge_failed' };
      if (result.status === 'guardian') return { status: 'guardian_merge' };
      if (result.status === 'none') {
        this.mergeCredential = null;
        this.mergeChoiceAvailable = false;
        this.ui.setState({ lastAuth: null });
        return { status: 'cancelled' };
      }
      return { status: 'merge_pending' };
    } catch (error) {
      return { status: 'error', code: error instanceof AuthError ? error.code : 'unknown' };
    }
  }

  private async finishSignIn(status: 'linked' | 'restored'): Promise<LinkOutcome> {
    const s = await this.auth.getSession();
    if (!s || s.user.isAnonymous) throw new AuthError('session_ended', 'no signed-in session');
    // Another account (not the guest linked in place): the guest's plan, done ids and queued changes are not its.
    if (this.store.getState().session.userId !== s.user.id) await this.planStore.getState().reset();
    this.store.getState().setSession({ status: 'signed_in', userId: s.user.id, isGuest: false });
    this.store.getState().patch('profile', { is_guest: false });
    await this.softPrompt.clear();
    await this.billing.identify(s.user.id).catch(() => undefined);
    if (status === 'linked') await this.finalisePendingLink(s);
    this.ui.setState({ lastAuth: { kind: status, at: new Date(this.deps.clock()).toISOString() } });
    await this.sync.resume();
    await this.sync.pullState({ full: true }).catch(() => undefined);
    void this.refreshGuardianConsent();
    if (this.ui.getState().onboarding.completedAt) void notificationPreferences(this).sync();
    return { status };
  }

  /**
   * Guardian consent for the analytics policy (DPDP): only an active consent with the `account`
   * scope counts, as on the API. Adults need none. Offline, the last answer for this user stands;
   * with none, nothing behavioural is sent while `minor.defer_sync_until_consent` is on.
   */
  async refreshGuardianConsent(): Promise<void> {
    const userId = this.store.getState().session.userId;
    if (!userId || audienceFromAgeBand(this.ageBand()) === 'adult') return;
    try {
      this.noteGuardianConsent(userId, await unwrap(this.api.GET('/v1/guardian/consent')));
    } catch {
      /* offline: keep the last answer */
    }
  }

  /** A consent answer for `userId` (the refresh above, or a screen's `GET /v1/guardian/consent`). */
  noteGuardianConsent(userId: string, consent: { scopes: readonly string[] }): void {
    if (consent.scopes.includes('account')) this.consentUserId = userId;
    else if (this.consentUserId === userId) this.consentUserId = null;
  }

  private async prepareLinkFinalisation(userId: string): Promise<void> {
    const key = this.newId();
    await this.deps.stores.secure.set(PENDING_LINK_KEY, JSON.stringify({ userId, key }));
  }

  /** A failed request remains queued for restart, reconnect, or a later retry. */
  private finalisePendingLink(session: AuthSession): Promise<void> {
    if (this.linkFinalisation) return this.linkFinalisation;
    const task = (async () => {
      try {
        const secure = this.deps.stores.secure;
        const raw = await secure.get(PENDING_LINK_KEY);
        if (!raw || session.user.isAnonymous || !this.deps.network.isOnline()) return;
        const pending = JSON.parse(raw) as { userId?: string; key?: string };
        if (pending.userId !== session.user.id || !pending.key) return;
        const api = createMobileApiClient({
          baseUrl: this.deps.env.API_BASE_URL, fetch: this.deps.fetch,
          getAccessToken: async () => session.accessToken,
          variant: this.deps.variant.id, platform: this.deps.platform, deviceId: this.deps.deviceId,
          ...(this.deps.appVersion ? { appVersion: this.deps.appVersion } : {}),
        });
        await unwrap(api.POST('/v1/auth/linked', { body: {}, params: { header: { 'Idempotency-Key': pending.key } } }));
        if (await secure.get(PENDING_LINK_KEY) === raw) await secure.delete(PENDING_LINK_KEY);
      } catch {
        this.logger.warn('auth.linked_finalise_failed', { code: 'linked' });
        if (!this.stopped && this.linkRetryTimer === null) {
          this.linkRetryTimer = this.deps.scheduler.setTimeout(() => {
            this.linkRetryTimer = null;
            void this.auth.getSession().then((current) => current && this.finalisePendingLink(current)).catch(() => undefined);
          }, 30_000);
        }
      }
    })();
    this.linkFinalisation = task.finally(() => { this.linkFinalisation = null; });
    return this.linkFinalisation;
  }

  /** AUTH-12: sign out wipes this profile's local data and starts a fresh guest (TRD §6). */
  async signOut(): Promise<void> {
    if (this.signingOut) return;
    this.signingOut = true;
    let paused = false;
    let stopped = false;
    try {
      if (this.merge.isRunning() || await this.merge.hasPending()) throw new AuthError('unknown', 'merge in progress');
      if (this.sessionPromise) await this.sessionPromise;
      paused = true;
      await this.sync.pause();
      // All of it (sync, reconnect listeners, timers): boot() starts them again, once.
      this.stop();
      stopped = true;
      await this.changeAccount(() => this.auth.signOut({ scope: 'local' }));
      // The providers' own sessions, best effort: the account on this phone has already ended.
      await this.deps.google.signOut().catch(() => undefined);
      await this.billing.logOut().catch(() => undefined);
      await this.wipeLocalProfile();
    } finally {
      // A failure before the account changed boots this profile again with sync running.
      await this.afterAccountChange(paused, stopped);
    }
  }

  /** AUTH-12: lessons and reviews this profile has not yet sent to the server. */
  unsynced(): Promise<{ total: number; lessons: number; reviews: number }> {
    return unsyncedSummary(this.deps.stores.storage);
  }

  /**
   * AUTH-25: hands this phone to another profile without mixing their data. The caller holds the
   * target's session in a separate client and has flushed this profile's outbox. This profile's
   * local data is wiped as on sign-out (its progress is on the server), the session is adopted,
   * `beforeBoot` seeds the next profile's local state, and the app boots on it.
   */
  async switchProfile(source: AuthClient, expected: AuthSession['user'], beforeBoot?: () => Promise<void>): Promise<void> {
    if (this.signingOut || this.merge.isRunning() || (await this.merge.hasPending())) throw new AuthError('unknown', 'account change in progress');
    this.signingOut = true;
    let paused = false;
    let stopped = false;
    try {
      if (this.sessionPromise) await this.sessionPromise;
      paused = true;
      await this.sync.pause();
      // Queued events belong to this profile: they must reach the server before anything moves.
      if ((await this.deps.stores.storage.outbox.count()) > 0) throw new AuthError('unknown', 'unsynced');
      this.stop();
      stopped = true;
      await this.changeAccount(() => this.auth.adoptSession(source, expected));
      await this.wipeLocalProfile();
      await beforeBoot?.();
      await this.billing.identify(expected.id).catch(() => undefined);
    } finally {
      await this.afterAccountChange(paused, stopped);
    }
    await this.sync.pullState({ full: true }).catch(() => undefined);
  }

  /**
   * Runs the account change of a sign-out or switch. The wipe is marked owed first, so if the app
   * stops before `wipeLocalProfile` ends (a crash, a storage error), boot() finishes it before this
   * profile's data or outbox can reach the next account. If the change fails and the session is
   * still this profile's, nothing is owed.
   */
  private async changeAccount(change: () => Promise<unknown>): Promise<void> {
    const kv = this.deps.stores.kv;
    const userOf = async () => (await this.auth.getSession().catch(() => null))?.user.id ?? null;
    const before = await userOf();
    // Queued product events are this profile's: never sent with the next account's token.
    this.analytics.clear();
    await kv.set(WIPE_KEY, '1');
    try {
      await change();
    } catch (err) {
      if ((await userOf()) === before) await kv.delete(WIPE_KEY).catch(() => undefined);
      throw err;
    }
  }

  /** The end of a sign-out or switch: boot again if stopped, then let sync run unless a wipe is still owed. */
  private async afterAccountChange(paused: boolean, stopped: boolean): Promise<void> {
    this.signingOut = false;
    if (stopped) await this.boot();
    if (paused && !(await this.deps.stores.kv.get(WIPE_KEY).catch(() => '1'))) await this.sync.unpause().catch(() => undefined);
  }

  /**
   * This profile's local data, as sign-out and a profile switch wipe it (auth flow §6.7 step 6).
   * Data first: an OS refusal in the device-side clears at the end must not leave this profile's
   * data, plan or outbox for the next one.
   */
  private async wipeLocalProfile(): Promise<void> {
    this.analytics.clear();
    await notificationPreferences(this).clear();
    await this.deps.stores.secure.delete(PENDING_LINK_KEY);
    // Guardian consent: the teen's held request and the parent's link codes (features/guardian).
    for (const k of ['guardian.request.v1', 'guardian.link-codes.v1']) await this.deps.stores.secure.delete(k);
    // Content bundles are public and their files stay on the device: keep their rows (or the files
    // are never evicted). Pins were the signed-in account's Pro downloads, so they end here.
    const bundles = await this.deps.stores.storage.bundles.all();
    await this.deps.stores.storage.wipe();
    for (const b of bundles) await this.deps.stores.storage.bundles.put({ ...b, pinned: b.pinned && b.source === 'seed' });
    // The learner's queued photo doubt (and its file) and role-play "to revisit" marks.
    await clearQueuedPhoto(this);
    await this.deps.stores.kv.delete(REVISIT_KEY);
    for (const k of ['onboarding.v1', PREFS_KEY, LESSONS_KEY, UPSELL_KEY]) await this.deps.stores.kv.delete(k);
    await this.softPrompt.clear();
    this.store.getState().reset();
    await this.planStore.getState().reset();
    // The device side, best effort. A reminder plan still being built finishes first, then is cleared.
    await this.reminderPlan.catch(() => undefined);
    await this.deps.notifier.replacePlan([]).catch(() => undefined);
    await this.widget.clear().catch(() => undefined);
    // Every other key this profile wrote (labs, reviews, tutor, drill, mocks, ...) goes too. Kept: the
    // install's id, the clock baseline (it stops a rolled-back clock) and the public content manifests.
    await this.deps.stores.kv.clearExcept((k) => k === DEVICE_ID_KEY || k === LATEST_SEEN_KEY || k.startsWith('content.manifest.v1:'));
  }

  // ── Pro (PAY-01, PAY-08, PAY-09) ──────────────────────────────────────────

  /**
   * Buys Pro through the BillingProvider, then waits for the server to confirm (PAY-08). Pro is
   * never unlocked from the store result alone: the entitlement comes from `/v1/sync/state`.
   */
  purchasePro(opts: { confirmTimeoutMs?: number; pollMs?: number } = {}): Promise<UiState['purchase']> {
    // One store purchase at a time: a second tap must not open a second payment sheet.
    this.purchasing ??= this.buyPro(opts).finally(() => { this.purchasing = null; });
    return this.purchasing;
  }

  private async buyPro(opts: { confirmTimeoutMs?: number; pollMs?: number }): Promise<UiState['purchase']> {
    const session = await this.auth.getSession();
    if (!session || session.user.isAnonymous) return this.setPurchase({ status: 'failed', code: 'sign_in_required' });
    let result: PurchaseResult;
    try {
      await this.billing.identify(session.user.id).catch(() => undefined);
      const offer = (await this.billing.offers())[0];
      if (!offer) return this.setPurchase({ status: 'failed', code: 'no_offer' });
      result = await this.billing.purchase(offer.productId);
    } catch {
      // A store that is not set up (RevenueCat stub) or not reachable.
      return this.setPurchase({ status: 'failed', code: 'store_unavailable' });
    }
    if (result.status === 'cancelled') return this.setPurchase({ status: 'cancelled' });
    if (result.status === 'pending') return this.setPurchase({ status: 'pending' });
    if (result.status === 'failed') return this.setPurchase({ status: 'failed', code: result.code });
    return this.confirmPro(opts);
  }

  /**
   * One Idempotency-Key per write `intent` until the server answers, so a tap again after a lost
   * response replays the first request instead of spending gems or answering twice.
   */
  async idempotent<T>(intent: string, send: (key: string) => Promise<T>): Promise<T> {
    let key = this.retryKeys.get(intent);
    if (!key) this.retryKeys.set(intent, (key = this.newId()));
    try {
      const out = await send(key);
      this.retryKeys.delete(intent);
      return out;
    } catch (error) {
      // An API answer is final; only a lost response (network error) keeps the key for the retry.
      if (error instanceof ApiError) this.retryKeys.delete(intent);
      throw error;
    }
  }

  /** PAY-08 [Check again]: polls the server for the entitlement; never starts a new store purchase. */
  async confirmPro(opts: { confirmTimeoutMs?: number; pollMs?: number } = {}): Promise<UiState['purchase']> {
    this.setPurchase({ status: 'confirming' });
    const deadline = this.deps.clock() + (opts.confirmTimeoutMs ?? 30_000);
    for (;;) {
      await this.sync.pullState({ full: true }).catch(() => undefined);
      if (this.store.getState().entitlement?.plan === 'pro') return this.setPurchase({ status: 'done' });
      if (this.deps.clock() >= deadline) return this.setPurchase({ status: 'pending' });
      await new Promise<void>((r) => this.deps.scheduler.setTimeout(r, opts.pollMs ?? 1500));
    }
  }

  /**
   * `/v1/billing/intro-eligibility`: the ₹1 month is offered only when the server says so (R38).
   * Offline or as a guest before the first session, the price from `/v1/config` stands and no
   * intro is promised.
   */
  async introEligibility(): Promise<IntroEligibility> {
    const pricing = this.ui.getState().config.pricing;
    try {
      await this.ensureSession();
      const e = await unwrap(this.api.GET('/v1/billing/intro-eligibility'));
      return { eligible: e.eligible, eligibleHint: e.eligible_hint, introPricePaise: e.intro_price_paise, pricePaise: e.price_paise };
    } catch {
      return { eligible: false, eligibleHint: false, introPricePaise: null, pricePaise: pricing.monthly_paise };
    }
  }

  /**
   * Registers this install with `/v1/devices` (push token, permission, locale, time zone) so the
   * server can send pushes the local plan cannot (TRD §12). Safe to call often; it is an upsert.
   */
  async registerDevice(): Promise<boolean> {
    try {
      await this.ensureSession();
      if (!(await this.auth.getAccessToken())) return false;
      const permission = await this.deps.notifier.permission();
      const token = await this.deps.notifier.pushToken();
      await unwrap(
        this.api.POST('/v1/devices', {
          body: {
            app_version: this.deps.appVersion ?? '1.0.0',
            platform: this.deps.platform,
            locale: this.ui.getState().locale,
            timezone: this.deps.timeZone(),
            notif_permission: permission === 'granted' ? 'granted' : permission === 'denied' ? 'denied' : 'not_asked',
            push_enabled: permission === 'granted' && token !== null,
            push_token: token,
          },
        }),
      );
      return true;
    } catch {
      return false;
    }
  }

  /**
   * `/v1/notifications/opened`: an app open resets the ignored-push count and any auto-pause
   * (R34); a tapped server push also passes its outbox id. Best effort.
   */
  async notificationOpened(outboxId: string | null): Promise<void> {
    try {
      await this.ensureSession();
      if (!(await this.auth.getAccessToken())) return;
      await unwrap(this.api.POST('/v1/notifications/opened', { body: { id: outboxId } }));
    } catch {
      // Offline or signed out: the next open reports again.
    }
  }

  private setPurchase(p: UiState['purchase']): UiState['purchase'] {
    this.ui.setState({ purchase: p });
    return p;
  }

  // ── Preferences, reminders and the widget ─────────────────────────────────

  async savePrefs(patch: Prefs): Promise<void> {
    const cur = this.ui.getState();
    const next: Prefs = { themePref: cur.themePref, haptics: cur.haptics, sounds: cur.sounds, locale: cur.locale, analyticsSince: cur.analyticsSince, downloadWifiOnly: cur.downloadWifiOnly, downloadBothLanguages: cur.downloadBothLanguages, ...patch };
    this.ui.setState(patch);
    await this.deps.stores.kv.set(PREFS_KEY, JSON.stringify(next));
  }

  /** SET-11 "Help improve {brand}": the same state the analytics policy reads (the synced opt-out). */
  analyticsOptIn(): boolean {
    return profileSettings(this.store.getState().profile)['analytics_opt_out'] !== true;
  }

  /**
   * SET-11: flips the synced `analytics_opt_out` — the setting the API's ingest honours — so the
   * policy, this phone and the server agree at once; the profile's next state pull confirms it.
   */
  async setAnalyticsOptIn(on: boolean): Promise<void> {
    const profile = this.store.getState().profile;
    if (profile) this.store.setState({ profile: { ...profile, settings: { ...profileSettings(profile), analytics_opt_out: !on } } as ProfileSection });
    // Queued events were sent under the old answer; off means nothing further leaves.
    if (!on) this.analytics.clear();
    await this.savePrefs({ analyticsSince: on ? new Date(this.deps.clock()).toISOString() : null });
    await this.record('settings_changed', { key: 'analytics_opt_out', value: !on });
  }

  audience(): NotifyAudience {
    const b = this.ageBand();
    return b === '18p' ? 'adult' : b === '13_17' ? 'teen' : b === null ? 'teen' : 'child';
  }

  /** Rebuilds the 7-day local notification plan (app open, after each sync). */
  refreshReminders(): Promise<number> {
    this.reminderPlan = this.reminderPlan.catch(() => 0).then(() => this.buildReminderPlan());
    return this.reminderPlan;
  }

  private async buildReminderPlan(): Promise<number> {
    const ob = this.ui.getState().onboarding;
    const audience = this.audience();
    const quiet = defaultQuietHours(audience, this.flags);
    const prefs = notificationPreferences(this).state.getState().prefs;
    // The API encodes times with seconds; the local planner accepts HH:MM.
    const hhmm = (time: string | null | undefined) => time?.slice(0, 5) ?? null;
    const st = this.store.getState();
    const plan = planLocalNotifications({
      now: this.deps.clock(),
      timeZone: this.deps.timeZone(),
      audience,
      prefs: {
        reminderEnabled: prefs?.reminder_enabled ?? ob.reminderAt !== null,
        dailyReminderAt: hhmm(prefs ? prefs.daily_reminder_at : ob.reminderAt),
        smartTiming: audience === 'adult' && (prefs?.smart_timing ?? false),
        streakSaver: audience === 'adult' && (prefs?.streak_saver ?? false),
        quietStart: hhmm(prefs?.quiet_start) ?? quiet.start,
        quietEnd: hhmm(prefs?.quiet_end) ?? quiet.end,
        schoolHours: audience !== 'adult' || (prefs?.school_hours ?? false),
      },
      config: notifyConfigFromFlags(audience, this.flags),
      todayQualified: st.streak?.today_qualified ?? false,
      streak: st.streak?.current ?? 0,
      lastActivityDay: null,
      dueCards: 0,
      rescueAvailable: false,
      mockRunnerOpen: false,
    });
    const pet = st.pet?.name ?? '';
    const minutes = st.profile?.daily_goal_minutes ?? ob.dailyGoalMinutes ?? 10;
    return applyNotificationPlan(this.deps.notifier, plan, (item) => ({
      title: this.appName(),
      body:
        item.kind === 'streak_risk'
          ? this.t('me_money:NTF-01.streak_risk_streak_saver_pool_1_adults', { streak: st.streak?.current ?? 0 })
          : item.kind === 'reminders_paused'
            ? this.t('me_money:NTF-01.reminders_paused')
            : this.t('me_money:NTF-01.daily_reminder_pool_1', { pet, min: minutes }),
    }));
  }

  async writeWidget(): Promise<void> {
    const st = this.store.getState();
    const quiet = defaultQuietHours(this.audience(), this.flags);
    const live = await widgetData(this);
    const snapshot = widgetSnapshot({
      now: this.deps.clock(),
      timeZone: this.deps.timeZone(),
      locale: this.ui.getState().locale,
      themePref: this.ui.getState().themePref,
      signedIn: st.session.status === 'signed_in',
      isUnder10: this.ageBand() === 'u10',
      streak: st.streak?.current ?? 0,
      goalProgress: st.streak?.today_qualified ? 1 : 0,
      freezeHeld: (st.streak?.freezes_equipped ?? 0) > 0,
      restDayToday: false,
      lastActivityDay: st.streak?.today_qualified ? this.today() : null,
      plant: { species: 'default', skin: null, stage: st.plant?.stage ?? 'seed', health: st.plant?.health ?? 'thriving' },
      pet: st.pet ? { species: st.pet.species, name: st.pet.name, state: live.petState, outfit: null } : null,
      healthByMissedDays: healthByMissedDays(),
      dueCards: live.dueCards,
      planItems: live.planItems,
      exam: live.exam,
      quietStart: quiet.start,
      quietEnd: quiet.end,
      eveningHour: null,
    });
    await this.widget.write(snapshot);
  }
}

function emptyState(nowIso: string): OnboardingState {
  return {
    step: 'welcome',
    locale: null,
    goals: [],
    schoolClass: null,
    birthYear: null,
    level: null,
    pet: null,
    seedPlanted: false,
    firstLesson: null,
    dailyGoalMinutes: null,
    reminderAt: null,
    completedAt: null,
    installedAt: nowIso,
  };
}

export type { SyncStateResponse };
