import { ApiError, type ApiClient, type components } from '@smriti/api-client';
import type { MessageKey, MessageValues } from '@smriti/i18n';

import { unwrap } from '../../services/api';
import type { SmritiApp } from '../../services/app';
import { parentSession } from '../parent/session';

type S = components['schemas'];
export type Scope = S['ConsentRequestCreate']['scopes'][number];
export type MyConsent = S['MyConsentOut'];
export type ConsentStatus = S['ConsentRequestStatus'];
export type ConsentForGuardian = S['ConsentRequestForGuardian'];
export type ConsentDecision = S['ConsentDecision'];
export type Learner = S['LearnerOut'];
export type GuardianLinkRequest = S['GuardianLinkRequestOut'];
export type TeenLinkRequest = S['TeenLinkRequestOut'];

/** AUTH-20's order. `account` is always asked and can't be switched off there. */
export const SCOPES: readonly Scope[] = ['account', 'social', 'community', 'voice', 'uploads'];
/** The server takes the on-screen copy version while no full notice version is published. */
export const CONSENT_NOTICE_VERSION = 'auth-20.copy-1';

export const SCOPE_NAME: Record<Scope, MessageKey> = {
  account: 'me_money:SET-17.scope_account',
  social: 'me_money:SET-17.scope_social',
  community: 'me_money:SET-17.scope_community',
  voice: 'me_money:SET-17.scope_voice',
  uploads: 'me_money:SET-17.scope_uploads',
};

const idem = (app: SmritiApp) => ({ 'Idempotency-Key': app.newId() });

/** A 404 on a cancel means it is already gone, which is what the caller wanted. */
const gone = (err: unknown) => {
  if (!(err instanceof ApiError && err.status === 404)) throw err;
};

/** `/consent/ask?scope=social&from=/friends`: where a gated feature sends a teen (AUTH-18). */
export const askHref = (scope: Scope, from: string) => `/consent/ask?scope=${scope}&from=${encodeURIComponent(from)}`;

export const isScope = (v: unknown): v is Scope => typeof v === 'string' && (SCOPES as readonly string[]).includes(v);

/** True when the learner may use a scoped feature: adults, or a teen whose guardian allowed it. */
export function scopeAllowed(c: MyConsent | undefined, scope: Scope): boolean {
  if (!c) return false;
  if (c.age_band === '18p' || c.state === 'not_required') return true;
  return c.state === 'granted' && c.scopes.includes(scope);
}

// ── Errors: every server code a consent or link call can return, as one problem ────────────────

export type Problem =
  | 'is_learner'
  | 'is_minor'
  | 'identity_required'
  | 'expired'
  | 'answered'
  | 'not_found'
  | 'rate_limited'
  | 'retry_later'
  | 'notice_outdated'
  | 'not_needed'
  | 'teen_only'
  | 'managed'
  | 'age_unknown'
  | 'sign_in'
  | 'offline'
  | 'server';

export function problemOf(err: unknown): Problem {
  if (!(err instanceof ApiError)) return 'offline';
  switch (err.code) {
    case 'guardian_is_learner':
      return 'is_learner';
    case 'guardian_is_minor':
      return 'is_minor';
    case 'guardian_identity_required':
      return 'identity_required';
    case 'consent_notice_outdated':
      return 'notice_outdated';
    case 'consent_request_expired':
    case 'link_request_expired':
      return 'expired';
    case 'consent_request_answered':
    case 'link_request_answered':
      return 'answered';
    case 'consent_retry_later':
      return 'retry_later';
    case 'consent_not_needed':
      return 'not_needed';
    case 'teen_only':
      return 'teen_only';
    case 'managed_account_required':
      return 'managed';
    case 'age_unknown':
      return 'age_unknown';
    case 'login_required':
    case 'session_ended':
      return 'sign_in';
    case 'network_error':
      return 'offline';
  }
  if (err.status === 410) return 'expired';
  if (err.status === 404) return 'not_found';
  if (err.status === 429) return 'rate_limited';
  return 'server';
}

/** `retry_at` from a 429 `consent_retry_later` (the server puts it on the problem). */
export const retryAtOf = (err: unknown): string | null => {
  const v = err instanceof ApiError ? (err.problem as { retry_at?: unknown }).retry_at : null;
  return typeof v === 'string' ? v : null;
};

/** The localized line for a problem. `name` is the learner's first name when known. */
export function problemText(t: (k: MessageKey, v?: MessageValues) => string, p: Problem, name = ''): string {
  switch (p) {
    case 'is_learner':
      return name ? t('auth:WEB-07.is_learner', { first_name: name }) : t('auth:WEB-07.is_learner_no_name');
    case 'is_minor':
      return t('auth:WEB-07.is_minor');
    case 'identity_required':
      return t('auth:WEB-07.identity_required');
    case 'expired':
      return name ? t('auth:WEB-07.review_expired', { first_name: name }) : t('auth:AUTH-22.expired_title');
    case 'answered':
      return t('auth:WEB-07.review_answered');
    case 'notice_outdated':
      return t('auth:AUTH-20.notice_changed');
    case 'not_needed':
      return t(pk('auth:AUTH-27.adult'));
    case 'teen_only':
      return t(pk('auth:AUTH-27.teen_only'));
    case 'managed':
      return t('auth:AUTH-24.child_side_line_shown_to_the_child_before_set_13');
    case 'age_unknown':
      return t(pk('auth:AUTH-18.age_unknown'));
    case 'not_found':
      return t(pk('auth:AUTH-27.code_invalid'));
    case 'rate_limited':
    case 'retry_later':
      return t('auth:AUTH-30.too_many_line');
    case 'sign_in':
      return t('auth:WEB-07.identity_required');
    case 'offline':
      return t('auth:AUTH-30.offline_line');
    default:
      return t('auth:AUTH-30.our_side_line');
  }
}

/** Keys in src/i18n/pending-social.json (not in the shared catalogue's types yet). */
export type PendingKey =
  | 'auth:AUTH-27.adult'
  | 'auth:AUTH-27.teen_only'
  | 'auth:AUTH-27.empty'
  | 'auth:AUTH-27.code_heading'
  | 'auth:AUTH-27.code_label'
  | 'auth:AUTH-27.code_submit'
  | 'auth:AUTH-27.code_invalid'
  | 'auth:AUTH-27.linked'
  | 'auth:AUTH-18.age_unknown'
  | 'auth:AUTH-13.offline'
  | 'auth:AUTH-15.reauth_required'
  | 'me_money:SET-18.link_title'
  | 'me_money:SET-18.link_body'
  | 'me_money:SET-18.link_make'
  | 'me_money:SET-18.link_qr_a11y'
  | 'me_money:SET-18.link_share_message'
  | 'me_money:SET-18.requests'
  | 'me_money:SET-18.status_pending'
  | 'me_money:SET-18.status_accepted'
  | 'me_money:SET-18.status_accepted_no_name'
  | 'me_money:SET-18.status_declined'
  | 'me_money:SET-18.status_expired'
  | 'me_money:SET-18.status_cancelled'
  | 'me_money:SET-18.review_elsewhere'
  | 'tutor_social:SOC-09.none'
  | 'tutor_social:SOC-10.unavailable'
  | 'tutor_social:SOC-25.missing'
  | 'tutor_social:SOC-05.qr_a11y';
export const pk = (k: PendingKey): MessageKey => k as MessageKey;

// ── The teen's own consent (AUTH-18, AUTH-21, AUTH-23) ──────────────────────────────────────────

export const loadMyConsent = (app: SmritiApp) => unwrap(app.api.GET('/v1/guardian/consent'));

/** The request this device made last, kept so AUTH-21 can keep waiting after a restart. */
export interface HeldRequest {
  id: string;
  code: string;
  link: string;
  channel: 'handoff' | 'link';
  expires_at: string;
  scopes: Scope[];
  from: string;
}

/** In secure storage (it holds the code), removed at sign-out (SmritiApp.signOut). */
const HELD_KEY = 'guardian.request.v1';

export async function heldRequest(app: SmritiApp): Promise<HeldRequest | null> {
  try {
    const raw = await app.deps.stores.secure.get(HELD_KEY);
    return raw ? (JSON.parse(raw) as HeldRequest) : null;
  } catch {
    return null;
  }
}

export async function forgetRequest(app: SmritiApp): Promise<void> {
  await app.deps.stores.secure.delete(HELD_KEY);
}

/** AUTH-18: ask for a guardian's OK (`account` is always included by the server). */
export async function createConsentRequest(app: SmritiApp, channel: 'handoff' | 'link', scope: Scope, from: string): Promise<HeldRequest> {
  const r = await unwrap(app.api.POST('/v1/guardian/consent-requests', { params: { header: idem(app) }, body: { channel, locale: app.ui.getState().locale, scopes: ['account', scope] } }));
  const held: HeldRequest = { id: r.id, code: r.code, link: r.link, channel: r.channel, expires_at: r.expires_at, scopes: r.scopes, from };
  await app.deps.stores.secure.set(HELD_KEY, JSON.stringify(held));
  // Scope names only; never the code, the link or anything the learner typed.
  app.track('guardian_consent_requested', { channel, gate: 'features', scopes: r.scopes });
  return held;
}

export const loadRequestStatus = async (app: SmritiApp, id: string) => (await unwrap(app.api.GET('/v1/guardian/consent-requests/{ref}', { params: { path: { ref: id } } }))) as ConsentStatus;

/** AUTH-21 [Cancel request]. A request that is already gone counts as cancelled. */
export async function cancelConsentRequest(app: SmritiApp, id: string): Promise<void> {
  await unwrap(app.api.DELETE('/v1/guardian/consent-requests/{request_id}', { params: { path: { request_id: id } } })).catch(gone);
  await forgetRequest(app);
}

// ── The guardian's side of a request (AUTH-20), on any signed-in client ─────────────────────────

export const readRequestAsGuardian = async (api: ApiClient, code: string) => (await unwrap(api.GET('/v1/guardian/consent-requests/{ref}', { params: { path: { ref: code } } }))) as ConsentForGuardian;

export const loadNotice = (app: SmritiApp) => unwrap(app.api.GET('/v1/guardian/consent-notice', { params: { query: { locale: app.ui.getState().locale } } }));

export function confirmConsent(app: SmritiApp, api: ApiClient, code: string, scopes: Scope[], method: 'google_same_device' | 'google_own_device', noticeVersion: string | null): Promise<ConsentDecision> {
  return unwrap(
    api.POST('/v1/guardian/consent-requests/{code}/confirm', {
      params: { path: { code }, header: idem(app) },
      body: { declaration: true, method, scopes, notice_version: noticeVersion ?? CONSENT_NOTICE_VERSION, platform: app.deps.platform, app_version: app.deps.appVersion ?? null },
    }),
  );
}

export const declineConsent = (app: SmritiApp, api: ApiClient, code: string): Promise<ConsentDecision> => unwrap(api.POST('/v1/guardian/consent-requests/{code}/decline', { params: { path: { code }, header: idem(app) } }));

// ── Parent mode: linked learners, SET-17 withdraw, SET-18 link requests ─────────────────────────

const parentApi = (app: SmritiApp) => parentSession(app).api;

export const loadLearners = async (app: SmritiApp) => (await unwrap(parentApi(app).GET('/v1/guardian/learners'))).learners;

export const withdrawScope = (app: SmritiApp, consentId: string, scope: Scope) =>
  unwrap(parentApi(app).DELETE('/v1/guardian/consents/{consent_id}/scopes/{scope}', { params: { path: { consent_id: consentId, scope }, header: idem(app) } }));

const CODES_KEY = 'guardian.link-codes.v1';

/** The code and link of each link request this phone made: AUTH-20 needs the code after the teen says yes. */
type Made = Record<string, { code: string; link: string }>;
async function made(app: SmritiApp): Promise<Made> {
  try {
    return JSON.parse((await app.deps.stores.secure.get(CODES_KEY)) ?? '{}') as Made;
  } catch {
    return {};
  }
}

export const madeLinkRequests = made;

/** SET-18 path 2: a code the teen claims on their own phone; the guardian picks scopes on AUTH-20. */
export async function createLinkRequest(app: SmritiApp) {
  const r = await unwrap(parentApi(app).POST('/v1/guardian/link-requests', { params: { header: idem(app) }, body: { scopes: [...SCOPES] } }));
  await app.deps.stores.secure.set(CODES_KEY, JSON.stringify({ ...(await made(app)), [r.id]: { code: r.code, link: r.link } }));
  return r;
}

export const loadLinkRequests = (app: SmritiApp) => unwrap(parentApi(app).GET('/v1/guardian/link-requests'));

export async function cancelLinkRequest(app: SmritiApp, id: string): Promise<void> {
  await unwrap(parentApi(app).DELETE('/v1/guardian/link-requests/{request_id}', { params: { path: { request_id: id } } })).catch(gone);
}

// ── AUTH-27 on the teen's phone ─────────────────────────────────────────────────────────────────

export const loadTeenLinkRequests = (app: SmritiApp) => unwrap(app.api.GET('/v1/me/link-requests'));
export const claimLinkRequest = (app: SmritiApp, code: string) => unwrap(app.api.POST('/v1/me/link-requests/claim', { body: { code: code.trim().toUpperCase() } }));

export async function answerLinkRequest(app: SmritiApp, id: string, accept: boolean, noticeVersion: string | null) {
  const params = { path: { request_id: id }, header: idem(app) };
  if (!accept) return unwrap(app.api.POST('/v1/me/link-requests/{request_id}/decline', { params }));
  return unwrap(app.api.POST('/v1/me/link-requests/{request_id}/accept', { params, body: { notice_version: noticeVersion ?? CONSENT_NOTICE_VERSION, platform: app.deps.platform, app_version: app.deps.appVersion ?? null } }));
}

// ── Account status (AUTH-17): the API answers 409 `account_deletion_scheduled` for a scheduled account ──

export interface AccountStatus {
  /** When a scheduled deletion happens, or null. */
  scheduledFor: string | null;
  /** Known only when `/v1/me` answered (never for a scheduled account). */
  accountKind: S['MeResponse']['account_kind'] | null;
}

export async function loadAccountStatus(app: SmritiApp): Promise<AccountStatus> {
  try {
    const me = await unwrap(app.api.GET('/v1/me'));
    return { scheduledFor: me.deletion_scheduled_for, accountKind: me.account_kind };
  } catch (err) {
    const at = err instanceof ApiError && err.code === 'account_deletion_scheduled' ? (err.problem as { scheduled_for?: unknown }).scheduled_for : null;
    if (typeof at === 'string') return { scheduledFor: at, accountKind: null };
    throw err;
  }
}

/** "Expires in 3 days" / "in 14 minutes": whole units, the largest that fits. */
export function durationText(ms: number, locale: 'en' | 'hi'): string {
  const min = Math.max(1, Math.round(ms / 60_000));
  const [n, unit] = min >= 1440 ? [Math.round(min / 1440), 'day'] : min >= 60 ? [Math.round(min / 60), 'hour'] : [min, 'minute'];
  return new Intl.NumberFormat(locale === 'hi' ? 'hi-IN' : 'en-IN', { style: 'unit', unit, unitDisplay: 'long' }).format(n);
}

export function dateText(iso: string, locale: 'en' | 'hi'): string {
  return new Intl.DateTimeFormat(locale === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' }).format(new Date(iso));
}

export const firstName = (name: string | null | undefined) => (name ?? '').trim().split(/\s+/)[0] ?? '';
