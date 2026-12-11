/**
 * FAKE API, dev and test only: guardian consent and link requests as apps/api `routes/guardian.py`
 * answers them (auth flow §6.10 and §6.11). A granted `social` scope opens the social gate, and a
 * consent links the teen to the guardian's parent dashboard, as the server's rows do.
 */
import type { components } from '@smriti/api-client';
import type { HttpResponse } from '@smriti/app-core';

import type { FeatureContext, FeatureModule, FeatureRequest } from './features';
import { json, raw } from './http';
import type { ParentFakes } from './parent';
import type { FakeUser } from './server';
import type { SocialFakes } from './social';

type S = components['schemas'];
type Scope = S['ConsentOut']['scopes'][number];
const SCOPES: Scope[] = ['account', 'social', 'community', 'voice', 'uploads'];
const HOUR = 3_600_000;

interface FakeConsentRequest {
  id: string;
  code: string;
  learnerId: string;
  guardianId: string | null;
  channel: 'handoff' | 'link';
  scopes: Scope[];
  status: S['ConsentRequestStatus']['status'];
  expiresAt: number;
  resolvedAt: number | null;
  granted: Scope[];
}

interface FakeConsent {
  id: string;
  learnerId: string;
  guardianId: string;
  scopes: Scope[];
  method: string;
  at: number;
  revokedAt: number | null;
}

interface FakeLinkRequest {
  id: string;
  code: string;
  guardianId: string;
  learnerId: string | null;
  scopes: Scope[];
  status: S['GuardianLinkRequestOut']['status'];
  createdAt: number;
  expiresAt: number;
  consentRequestId: string | null;
}

/** A problem body (RFC 9457 shape) so the app's ApiError carries the server's code. */
export const problem = (status: number, code: string, extra: Record<string, unknown> = {}): HttpResponse => json(status, { type: code, title: code, status, code, ...extra });

const sortScopes = (s: Iterable<Scope>) => SCOPES.filter((x) => new Set(s).has(x));

export class GuardianFakes implements FeatureModule {
  readonly requests: FakeConsentRequest[] = [];
  readonly consents: FakeConsent[] = [];
  readonly links: FakeLinkRequest[] = [];
  /** Hours a decline rests the ask button (`auth.consent_retry_h`). */
  retryHours = 24;
  /** Simulates the consent notice failing to load. */
  noticeDown = false;
  private seq = 0;

  constructor(
    private readonly ctx: FeatureContext,
    private readonly parent: ParentFakes,
    private readonly social: SocialFakes,
  ) {
    social.consentPending = (id) => {
      this.expire();
      return this.requests.some((r) => r.learnerId === id && r.status === 'pending');
    };
  }

  private id(): string {
    return `00000000-0000-4000-9000-${(++this.seq).toString(16).padStart(12, '0')}`;
  }

  private codes = 0;
  /** An 8-character code, as the server's `new_code` (letters and digits). */
  private code(): string {
    return `GC${(++this.codes).toString(36).toUpperCase().padStart(6, '0')}`;
  }

  private now(): number {
    return this.ctx.clock();
  }

  private band(u: FakeUser) {
    return this.ctx.state(u).profile?.age_band ?? null;
  }

  private first(u: FakeUser | null): string | null {
    return u?.displayName?.trim().split(/\s+/)[0] ?? null;
  }

  active(learnerId: string): FakeConsent | null {
    return this.consents.find((c) => c.learnerId === learnerId && c.revokedAt === null) ?? null;
  }

  private sync(learnerId: string): void {
    const c = this.active(learnerId);
    if (c?.scopes.includes('social')) this.social.consent.add(learnerId);
    else this.social.consent.delete(learnerId);
  }

  private retryAt(learnerId: string): number | null {
    const last = [...this.requests].reverse().find((r) => r.learnerId === learnerId && r.status === 'declined');
    const at = last?.resolvedAt ? last.resolvedAt + this.retryHours * HOUR : null;
    return at && at > this.now() ? at : null;
  }

  private expire(): void {
    for (const r of this.requests) if (r.status === 'pending' && r.expiresAt <= this.now()) Object.assign(r, { status: 'expired', resolvedAt: this.now() });
    for (const l of this.links) if (l.status === 'pending' && l.expiresAt <= this.now()) l.status = 'expired';
  }

  myConsent(u: FakeUser): S['MyConsentOut'] {
    this.expire();
    const band = this.band(u);
    const c = this.active(u.id);
    const pending = this.requests.find((r) => r.learnerId === u.id && r.status === 'pending') ?? null;
    const last = [...this.requests].reverse().find((r) => r.learnerId === u.id);
    const revoked = this.consents.some((x) => x.learnerId === u.id && x.revokedAt !== null);
    const retry = this.retryAt(u.id);
    const state: S['MyConsentOut']['state'] = band === '18p' ? 'not_required' : c ? 'granted' : pending ? 'pending' : last?.status === 'declined' ? 'declined' : revoked ? 'revoked' : 'required';
    return {
      state,
      age_band: band,
      needs_consent: band === '13_17' && !c,
      scopes: c?.scopes ?? [],
      consent_id: c?.id ?? null,
      consented_at: c ? new Date(c.at).toISOString() : null,
      pending_request_id: pending?.id ?? null,
      retry_at: retry ? new Date(retry).toISOString() : null,
      pending_link_requests: this.links.filter((l) => l.learnerId === u.id && l.status === 'pending').length,
    };
  }

  private consentOut(c: FakeConsent): S['ConsentOut'] {
    return { id: c.id, learner_user_id: c.learnerId, scopes: c.scopes, method: c.method, age_assurance: 'self_declared', notice_version: 'auth-20.copy-1', consented_at: new Date(c.at).toISOString(), revoked_at: c.revokedAt ? new Date(c.revokedAt).toISOString() : null };
  }

  private statusOut(r: FakeConsentRequest): S['ConsentRequestStatus'] {
    const retry = r.status === 'declined' ? this.retryAt(r.learnerId) : null;
    return { id: r.id, status: r.status, scopes: r.scopes, granted_scopes: r.granted, expires_at: new Date(r.expiresAt).toISOString(), resolved_at: r.resolvedAt ? new Date(r.resolvedAt).toISOString() : null, retry_at: retry ? new Date(retry).toISOString() : null };
  }

  /** The checks on a code the guardian reads, confirms or declines (guardian.py `_open_by_code`). */
  private byCode(code: string): FakeConsentRequest | HttpResponse {
    this.expire();
    const r = this.requests.find((x) => x.code === code.toUpperCase());
    if (!r) return problem(404, 'not_found');
    if (r.status === 'expired' || r.status === 'cancelled') return problem(410, 'consent_request_expired');
    if (r.status !== 'pending') return problem(409, 'consent_request_answered');
    return r;
  }

  route(req: FeatureRequest): HttpResponse | null {
    const { method: m, path: p, user: u, body } = req;
    if (!p.startsWith('/v1/guardian/') && !p.startsWith('/v1/me/link-requests')) return null;
    let r: RegExpExecArray | null;

    if (m === 'GET' && p === '/v1/guardian/consent-notice' && this.noticeDown) return problem(503, 'unavailable');
    if (m === 'GET' && p === '/v1/guardian/consent-notice') return json(200, { version: null, url: null, locale: req.url.searchParams.get('locale') === 'hi' ? 'hi' : 'en', published: false });
    if (m === 'GET' && p === '/v1/guardian/consent') return json(200, this.myConsent(u));

    if (m === 'POST' && p === '/v1/guardian/consent-requests') {
      if (u.isAnonymous) return problem(401, 'login_required');
      const band = this.band(u);
      if (band === '18p') return problem(409, 'consent_not_needed');
      if (!band) return problem(409, 'age_unknown');
      if (band !== '13_17') return problem(403, 'managed_account_required');
      const retry = this.retryAt(u.id);
      if (retry) return problem(429, 'consent_retry_later', { retry_at: new Date(retry).toISOString() });
      for (const x of this.requests) if (x.learnerId === u.id && x.status === 'pending') Object.assign(x, { status: 'cancelled', resolvedAt: this.now() });
      const channel = body.channel === 'handoff' ? 'handoff' : 'link';
      const id = this.id();
      const code = this.code();
      const out: FakeConsentRequest = { id, code, learnerId: u.id, guardianId: null, channel, scopes: sortScopes(['account', ...((body.scopes as Scope[]) ?? [])]), status: 'pending', expiresAt: this.now() + (channel === 'handoff' ? 15 * 60_000 : 72 * HOUR), resolvedAt: null, granted: [] };
      this.requests.push(out);
      return json(201, { id, code, link: `http://fake.local/guardian/${code}`, channel, scopes: out.scopes, expires_at: new Date(out.expiresAt).toISOString(), email_sent: false });
    }
    if ((r = /^\/v1\/guardian\/consent-requests\/([^/]+)$/.exec(p))) {
      const ref = r[1]!;
      if (m === 'DELETE') {
        const x = this.requests.find((y) => y.id === ref && y.learnerId === u.id && y.status === 'pending');
        if (!x) return problem(404, 'not_found');
        Object.assign(x, { status: 'cancelled', resolvedAt: this.now() });
        return raw(204, '', 'text/plain');
      }
      if (m !== 'GET') return null;
      if (/^[0-9a-f-]{36}$/.test(ref)) {
        this.expire();
        const x = this.requests.find((y) => y.id === ref && y.learnerId === u.id);
        return x ? json(200, this.statusOut(x)) : problem(404, 'not_found');
      }
      if (u.isAnonymous) return problem(401, 'login_required');
      const x = this.byCode(ref);
      if (!('id' in x)) return x;
      const learner = this.ctx.user(x.learnerId);
      const pet = learner ? this.ctx.state(learner).pet : null;
      return json(200, { request_id: x.id, learner_first_name: this.first(learner), pet_name: pet?.name ?? null, pet_species: pet?.species ?? null, app_variant: null, scopes: x.scopes, expires_at: new Date(x.expiresAt).toISOString() });
    }
    if ((r = /^\/v1\/guardian\/consent-requests\/([^/]+)\/(confirm|decline)$/.exec(p)) && m === 'POST') {
      if (u.isAnonymous) return problem(401, 'login_required');
      const x = this.byCode(r[1]!);
      if (!('id' in x)) return x;
      if (x.learnerId === u.id) return problem(403, 'guardian_is_learner');
      if (x.guardianId && x.guardianId !== u.id) return problem(404, 'not_found');
      if (this.band(u) !== null && this.band(u) !== '18p') return problem(403, 'guardian_is_minor');
      x.resolvedAt = this.now();
      x.guardianId = u.id;
      if (r[2] === 'decline') {
        x.status = 'declined';
        return json(200, { request_id: x.id, status: 'declined', consent: null });
      }
      if (body.declaration !== true) return problem(422, 'validation_error');
      x.status = 'granted';
      x.granted = sortScopes(['account', ...((body.scopes as Scope[]) ?? []).filter((s) => x.scopes.includes(s))]);
      for (const c of this.consents) if (c.learnerId === x.learnerId && c.revokedAt === null) c.revokedAt = this.now();
      const consent: FakeConsent = { id: this.id(), learnerId: x.learnerId, guardianId: u.id, scopes: x.granted, method: String(body.method ?? 'google_own_device'), at: this.now(), revokedAt: null };
      this.consents.push(consent);
      this.sync(x.learnerId);
      this.parent.link(u.id, x.learnerId, this.first(this.ctx.user(x.learnerId)) ?? '', { kind: 'consent', ageBand: '13_17' });
      return json(200, { request_id: x.id, status: 'granted', consent: this.consentOut(consent) });
    }
    if ((r = /^\/v1\/guardian\/consents\/([^/]+)\/scopes\/([^/]+)$/.exec(p)) && m === 'DELETE') {
      const c = this.consents.find((x) => x.id === r![1] && x.guardianId === u.id);
      if (!c) return problem(404, 'not_found');
      if (c.revokedAt !== null) return problem(409, 'consent_not_active');
      if (r[2] === 'account') c.revokedAt = this.now();
      else c.scopes = c.scopes.filter((s) => s !== r![2]);
      this.sync(c.learnerId);
      return json(200, this.consentOut(c));
    }
    if (m === 'GET' && p === '/v1/guardian/learners') {
      const mine = (this.parent.links.get(u.id) ?? []).map((l) => {
        const c = this.consents.filter((x) => x.learnerId === l.childId && x.guardianId === u.id).at(-1) ?? null;
        return { user_id: l.childId, first_name: l.firstName, age_band: l.ageBand, kind: l.kind, linked_at: new Date(c?.at ?? this.now()).toISOString(), consent: c ? this.consentOut(c) : null };
      });
      return json(200, { learners: mine });
    }

    // ── SET-18 path 2: the guardian's link requests ──
    if (m === 'POST' && p === '/v1/guardian/link-requests') {
      if (this.band(u) !== null && this.band(u) !== '18p') return problem(403, 'guardian_is_minor');
      const code = this.code();
      const l: FakeLinkRequest = { id: this.id(), code, guardianId: u.id, learnerId: null, scopes: sortScopes(['account', ...((body.scopes as Scope[]) ?? [])]), status: 'pending', createdAt: this.now(), expiresAt: this.now() + 72 * HOUR, consentRequestId: null };
      this.links.push(l);
      return json(201, { id: l.id, code, link: `http://fake.local/guardian/link/${code}`, scopes: l.scopes, expires_at: new Date(l.expiresAt).toISOString() });
    }
    if (m === 'GET' && p === '/v1/guardian/link-requests') {
      this.expire();
      return json(
        200,
        this.links
          .filter((l) => l.guardianId === u.id)
          .reverse()
          .map((l) => ({ id: l.id, status: l.status, scopes: l.scopes, learner_first_name: l.status === 'accepted' && l.learnerId ? this.first(this.ctx.user(l.learnerId)) : null, consent_request_id: l.consentRequestId, created_at: new Date(l.createdAt).toISOString(), expires_at: new Date(l.expiresAt).toISOString() })),
      );
    }
    if ((r = /^\/v1\/guardian\/link-requests\/([^/]+)$/.exec(p)) && m === 'DELETE') {
      const l = this.links.find((x) => x.id === r![1] && x.guardianId === u.id && x.status === 'pending');
      if (!l) return problem(404, 'not_found');
      l.status = 'cancelled';
      return raw(204, '', 'text/plain');
    }

    // ── AUTH-27 on the teen's phone ──
    if (p.startsWith('/v1/me/link-requests')) {
      const band = this.band(u);
      if (band === '18p') return problem(409, 'consent_not_needed');
      if (band !== '13_17') return problem(403, 'teen_only');
      this.expire();
      const teenOut = (l: FakeLinkRequest): S['TeenLinkRequestOut'] => ({ id: l.id, status: l.status, parent_first_name: this.first(this.ctx.user(l.guardianId)), scopes: l.scopes, expires_at: new Date(l.expiresAt).toISOString() });
      if (m === 'GET' && p === '/v1/me/link-requests') return json(200, this.links.filter((l) => l.learnerId === u.id && l.status === 'pending').map(teenOut));
      if (m === 'POST' && p === '/v1/me/link-requests/claim') {
        const l = this.links.find((x) => x.code === String(body.code ?? '').toUpperCase());
        if (!l || l.guardianId === u.id || (l.learnerId && l.learnerId !== u.id)) return problem(404, 'not_found');
        if (l.status !== 'pending') return problem(410, 'link_request_expired');
        l.learnerId = u.id;
        return json(200, teenOut(l));
      }
      if ((r = /^\/v1\/me\/link-requests\/([^/]+)\/(accept|decline)$/.exec(p)) && m === 'POST') {
        const l = this.links.find((x) => x.id === r![1] && x.learnerId === u.id);
        if (!l) return problem(404, 'not_found');
        if (l.status === 'accepted' || l.status === 'declined') return problem(409, 'link_request_answered');
        if (l.status !== 'pending') return problem(410, 'link_request_expired');
        if (r[2] === 'decline') {
          l.status = 'declined';
          return json(200, { id: l.id, status: 'declined', consent_request_id: null });
        }
        for (const x of this.requests) if (x.learnerId === u.id && x.status === 'pending') Object.assign(x, { status: 'cancelled', resolvedAt: this.now() });
        const cr: FakeConsentRequest = { id: this.id(), code: l.code, learnerId: u.id, guardianId: l.guardianId, channel: 'link', scopes: l.scopes, status: 'pending', expiresAt: this.now() + 72 * HOUR, resolvedAt: null, granted: [] };
        this.requests.push(cr);
        Object.assign(l, { status: 'accepted', consentRequestId: cr.id });
        return json(200, { id: l.id, status: 'accepted', consent_request_id: cr.id });
      }
    }
    return null;
  }
}
