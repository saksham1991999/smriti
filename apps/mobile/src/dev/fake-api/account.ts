/**
 * FAKE API, dev and test only: `GET /v1/me` and account deletion as apps/api `routes/me.py` and
 * `routes/accounts.py` answer them (auth flow §6.8): schedule after the grace period, then cancel.
 */
import type { components } from '@smriti/api-client';
import type { HttpResponse } from '@smriti/app-core';

import type { FeatureContext, FeatureModule, FeatureRequest } from './features';
import { problem } from './guardian';
import { json } from './http';

type S = components['schemas'];
const DAY = 86_400_000;

export class AccountFakes implements FeatureModule {
  /** User id → when the account is erased (ms). */
  readonly scheduled = new Map<string, number>();
  /** Set to make the next deletion answer 401 `reauth_required` (a sign-in older than 5 min). */
  staleSignIn = false;
  graceDays = 7;
  /** Simulates `/v1/me` failing (the account kind is then unknown). */
  meDown = false;
  /** The Apple authorization code sent with each deletion request (null when none). */
  readonly appleCodes: (string | null)[] = [];

  constructor(private readonly ctx: FeatureContext) {}

  route(req: FeatureRequest): HttpResponse | null {
    const { method: m, path: p, user: u } = req;
    if (m === 'GET' && p === '/v1/me' && this.meDown) return problem(503, 'unavailable');
    if (m === 'GET' && p === '/v1/me') {
      const st = this.ctx.state(u);
      const at = this.scheduled.get(u.id);
      // As the API's `current_user`: a scheduled account gets 409 with the date (auth flow §6.8).
      if (at) return problem(409, 'account_deletion_scheduled', { scheduled_for: new Date(at).toISOString() });
      const me: S['MeResponse'] = {
        account_kind: 'learner',
        deletion_scheduled_for: null,
        discoverable: false,
        entitlement: { cancel_at_period_end: false, is_intro: false, managed_in: 'none', ...u.entitlement },
        guardian_consent_state: 'not_required',
        handle: null,
        profile: st.profile as S['MeResponse']['profile'],
        referral_code: null,
        signed_up_at: u.signedUpAt ? new Date(u.signedUpAt).toISOString() : null,
      };
      return json(200, me);
    }
    if (p !== '/v1/account/deletion') return null;
    if (m === 'POST') {
      // As the API: a scheduled account gets 409 first (current_user), then a guest gets 401 (signed_in).
      const held = this.scheduled.get(u.id);
      if (held) return problem(409, 'account_deletion_scheduled', { scheduled_for: new Date(held).toISOString() });
      if (u.isAnonymous) return problem(401, 'login_required');
      if (this.staleSignIn) {
        this.staleSignIn = false;
        return problem(401, 'reauth_required');
      }
      this.appleCodes.push(typeof req.body.apple_authorization_code === 'string' ? req.body.apple_authorization_code : null);
      const at = this.scheduled.get(u.id) ?? this.ctx.clock() + this.graceDays * DAY;
      this.scheduled.set(u.id, at);
      return json(202, { scheduled_for: new Date(at).toISOString(), apple_revoked: typeof req.body.apple_authorization_code === 'string' });
    }
    if (m === 'DELETE') {
      if (!this.scheduled.delete(u.id)) return problem(409, 'not_scheduled');
      return json(200, { scheduled_for: null, apple_revoked: false });
    }
    return null;
  }
}
