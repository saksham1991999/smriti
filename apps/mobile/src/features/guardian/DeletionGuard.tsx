import { useAppStore } from '@smriti/app-core/react';
import { router, usePathname, type Href } from 'expo-router';
import { useEffect, useRef } from 'react';

import { useApp, useUiState } from '../../services/context';
import { loadAccountStatus } from './services';

/**
 * AUTH-17 entry (auth flow §6.8): when a signed-in account is scheduled for deletion (the API
 * answers 409 `account_deletion_scheduled`), open "Keep your account?". Checked once per account
 * and again after each sign-in; onboarding and the deletion screens themselves are left alone.
 */
export function DeletionGuard() {
  const app = useApp();
  const userId = useAppStore((s) => (s.session.status === 'signed_in' ? s.session.userId : null));
  const lastAuth = useUiState((s) => s.lastAuth?.at ?? null);
  const pathname = usePathname();
  const checked = useRef<string | null>(null);
  useEffect(() => {
    const key = userId ? `${userId}|${lastAuth ?? ''}` : null;
    if (!key || checked.current === key || !app.ui.getState().onboarding.completedAt) return;
    if (pathname === '/keep-account' || pathname === '/delete-account' || pathname === '/sign-in') return;
    checked.current = key;
    void loadAccountStatus(app)
      .then((s) => {
        if (s.scheduledFor) router.push('/keep-account' as Href);
      })
      // Offline or a server error: check again on the next screen change instead of never.
      .catch(() => {
        checked.current = null;
      });
  }, [app, userId, lastAuth, pathname]);
  return null;
}
