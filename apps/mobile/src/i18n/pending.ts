import type { Translator } from '@smriti/i18n';

import pending from './pending-learn.json';
import pendingAi from './pending-ai.json';
import pendingSocial from './pending-social.json';
import pendingM2 from './pending-m2.json';
import pendingM3 from './pending-m3.json';
import pendingM5 from './pending-m5.json';

/**
 * Strings the shared catalogue does not have yet in this branch: `learn:WEB-01.*` (tab names,
 * dev sign-in, fake pay) and `learn:WEB-02.*` (lesson player). They were written for the web app
 * and are copied, EN and HI, from that branch's `packages/i18n` so both apps say the same thing.
 * Only keys missing upstream are added, so once the shared catalogue has them this file does
 * nothing and can be deleted (listed under "Root changes needed").
 */
export function addPendingStrings(tr: Translator): number {
  let added = 0;
  for (const locale of ['en', 'hi'] as const) {
    const missing: Record<string, string> = {};
    for (const [k, v] of Object.entries(pending[locale] as Record<string, string>)) {
      if (!tr.i18n.exists(`learn:${k}`, { lng: locale, fallbackLng: false })) missing[k] = v;
    }
    if (Object.keys(missing).length) {
      tr.i18n.addResources(locale, 'learn', missing);
      added += Object.keys(missing).length;
    }
    // Social, consent and account keys (pending-social.json), AI keys (pending-ai.json) and the profile
    // switch and add-a-child keys (pending-m2.json), by namespace, the same way.
    // Role play mic and demo, and QR scan keys (pending-m3.json). AUTH-33 Google and generic save lines (pending-m5.json).
    for (const [ns, keys] of [pendingSocial, pendingAi, pendingM2, pendingM3, pendingM5].flatMap((p) => Object.entries(p[locale] as Record<string, Record<string, string>>))) {
      const absent = Object.fromEntries(Object.entries(keys).filter(([k]) => !tr.i18n.exists(`${ns}:${k}`, { lng: locale, fallbackLng: false })));
      if (Object.keys(absent).length) tr.i18n.addResources(locale, ns, absent);
      added += Object.keys(absent).length;
    }
  }
  return added;
}
