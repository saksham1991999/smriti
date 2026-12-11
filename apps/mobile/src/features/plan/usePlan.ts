import type { Plan } from '@smriti/app-core';
import { useStoreSelector } from '@smriti/app-core/react';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect } from 'react';
import { AppState } from 'react-native';

import { useApp } from '../../services/context';

/**
 * Today's plan and its done ids. On screen focus and app foreground: drops a past day's plan
 * (`refreshIfDayChanged`), else loads (cache first, then the server, else the device plan).
 */
export function usePlan(): { plan: Plan | null; doneIds: ReadonlySet<string> } {
  const app = useApp();
  const store = app.planStore;
  // A plan from a past day (the app stayed open over midnight) is dropped first, with its done ids.
  const refresh = useCallback(() => {
    void store
      .getState()
      .refreshIfDayChanged()
      .then((reloaded) => (reloaded ? null : store.getState().load()));
  }, [store]);
  useFocusEffect(refresh);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') refresh();
    });
    return () => sub.remove();
  }, [refresh]);
  return { plan: useStoreSelector(store, (s) => s.plan), doneIds: useStoreSelector(store, (s) => s.doneIds) };
}
