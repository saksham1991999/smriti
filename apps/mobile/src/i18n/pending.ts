import type { Translator } from '@smriti/i18n';

import pendingM2 from './pending-m2.json';
import pendingM3 from './pending-m3.json';
import pendingM5 from './pending-m5.json';

/**
 * Strings the shared catalogue does not have yet in this branch, by namespace: the profile switch
 * and add-a-child keys (pending-m2.json), role play mic, demo and QR scan keys (pending-m3.json),
 * AUTH-33 Google and generic save lines (pending-m5.json). Only keys missing upstream are added, so
 * once the shared catalogue has them a file adds nothing and can be deleted.
 */
export function addPendingStrings(tr: Translator): number {
  let added = 0;
  for (const locale of ['en', 'hi'] as const) {
    for (const [ns, keys] of [pendingM2, pendingM3, pendingM5].flatMap((p) => Object.entries(p[locale] as Record<string, Record<string, string>>))) {
      const absent = Object.fromEntries(Object.entries(keys).filter(([k]) => !tr.i18n.exists(`${ns}:${k}`, { lng: locale, fallbackLng: false })));
      if (Object.keys(absent).length) tr.i18n.addResources(locale, ns, absent);
      added += Object.keys(absent).length;
    }
  }
  return added;
}
