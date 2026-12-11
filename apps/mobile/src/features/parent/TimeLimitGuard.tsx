import { router, usePathname } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';

import { onForeground } from '../../platform/network';
import type { SmritiApp } from '../../services/app';
import { useApp } from '../../services/context';
import { useExperience } from '../little/experience';
import { isActivityPath, isExemptPath } from './activity';
import { deviceLimits } from './limits';

/** Opens SET-19 when the limit has ended. `inActivity` lets a running card or section finish. */
function enforce(app: SmritiApp, inActivity: boolean): void {
  const s = deviceLimits(app).state(inActivity);
  if (s.kind === 'times_up') {
    app.track('time_limit_reached', { limit_type: s.reason });
    router.push({ pathname: '/times-up', params: { reason: s.reason } });
  }
}

/** Call when a card or mock section ends inside an activity: SET-19 opens if the limit has ended (me-money §4.7). */
export function checkTimeLimitAfterStep(app: SmritiApp): void {
  enforce(app, false);
}

/**
 * SET-16 on the child's device: counts active minutes here, and when the daily limit or the
 * allowed hours end it opens SET-19, after the current card or mock section (me-money §4.7).
 * Rendered once in the root layout; does nothing unless app-core says limits apply here.
 */
export function TimeLimitGuard() {
  const app = useApp();
  const exp = useExperience();
  const path = usePathname();
  const pathRef = useRef(path);
  pathRef.current = path;

  const check = useCallback(() => {
    const p = pathRef.current;
    if (!isExemptPath(p)) enforce(app, isActivityPath(p));
  }, [app]);

  useEffect(() => {
    if (!exp.timeLimits) return;
    const limits = deviceLimits(app);
    void limits.refresh().then(check);
    const timer = setInterval(() => {
      void limits.addMinutes(1).then(check);
    }, 60_000);
    const off = onForeground(() => void limits.refresh().then(check));
    return () => {
      clearInterval(timer);
      off?.();
    };
  }, [app, exp.timeLimits, check]);

  useEffect(() => {
    if (exp.timeLimits) check();
  }, [path, exp.timeLimits, check]);

  return null;
}
