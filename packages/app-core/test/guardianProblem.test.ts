import { describe, expect, it } from 'vitest';

import { guardianProblemFor } from '../src';

describe('guardianProblemFor', () => {
  it('maps consent and link codes the same way', () => {
    expect(guardianProblemFor('link_request_expired', 400)).toBe('expired');
    expect(guardianProblemFor('consent_request_answered', 409)).toBe('answered');
    expect(guardianProblemFor('consent_retry_later', 429)).toBe('retry_later');
    expect(guardianProblemFor('session_ended', 401)).toBe('sign_in');
  });
  it('falls back on the status, then server', () => {
    expect(guardianProblemFor('gone', 410)).toBe('expired');
    expect(guardianProblemFor('missing', 404)).toBe('not_found');
    expect(guardianProblemFor('slow_down', 429)).toBe('rate_limited');
    expect(guardianProblemFor('toString', 500)).toBe('server');
  });
});
