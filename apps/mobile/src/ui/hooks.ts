import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { createHaptics, type Haptics } from '../platform/haptics';
import { useApp } from '../services/context';

/** Haptics that follow the Settings switch (SET-08); the OS setting applies on iOS by itself. */
export function useHaptics(): Haptics {
  const app = useApp();
  return useMemo(() => createHaptics(() => app.ui.getState().haptics), [app]);
}

/** Minutes, rounded up, for "{minutes} min" tiles. */
export function minutesOf(ms: number): number {
  return Math.max(1, Math.round(ms / 60_000));
}

/** Live connectivity: re-renders on reconnect (a plain isOnline() read is frozen at render). */
export function useOnline(): boolean {
  const app = useApp();
  const [online, setOnline] = useState(() => app.deps.network.isOnline());
  useEffect(() => app.deps.network.subscribe(setOnline), [app]);
  return online;
}

/**
 * One action at a time for a button: a second tap while the first runs is ignored, and `busy`
 * always clears, also when the action throws.
 */
export function useBusy(): [boolean, (action: () => Promise<unknown>) => Promise<void>] {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (action: () => Promise<unknown>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      await action();
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, []);
  return [busy, run];
}
