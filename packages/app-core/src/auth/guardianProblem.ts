/** Every server code a consent or link call can return, as one problem the screens have copy for. */
export type GuardianProblem =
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

const BY_CODE: Record<string, GuardianProblem> = {
  guardian_is_learner: 'is_learner',
  guardian_is_minor: 'is_minor',
  guardian_identity_required: 'identity_required',
  consent_notice_outdated: 'notice_outdated',
  consent_request_expired: 'expired',
  link_request_expired: 'expired',
  consent_request_answered: 'answered',
  link_request_answered: 'answered',
  consent_retry_later: 'retry_later',
  consent_not_needed: 'not_needed',
  teen_only: 'teen_only',
  managed_account_required: 'managed',
  age_unknown: 'age_unknown',
  login_required: 'sign_in',
  session_ended: 'sign_in',
  network_error: 'offline',
};

/** The problem for an API error's `code` and HTTP `status`. Callers decide what a non-API error means. */
export function guardianProblemFor(code: string, status: number): GuardianProblem {
  const known = Object.hasOwn(BY_CODE, code) ? BY_CODE[code] : undefined;
  if (known) return known;
  if (status === 410) return 'expired';
  if (status === 404) return 'not_found';
  if (status === 429) return 'rate_limited';
  return 'server';
}
