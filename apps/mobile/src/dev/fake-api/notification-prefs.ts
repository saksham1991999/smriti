import type { components } from '@smriti/api-client';
import type { HttpResponse } from '@smriti/app-core';

import type { FeatureContext, FeatureModule, FeatureRequest } from './features';
import { json } from './http';

type Prefs = components['schemas']['NotificationPrefs'];
const adultOnly = ['smart_timing', 'streak_saver', 'pet_plant_nudges', 'sleep_review', 'news'];
// The API's bool fields read these as true. shortcut: only these spellings, add others when an API test needs them.
const isOn = (v: unknown) => v === true || v === 1 || (typeof v === 'string' && ['1', 'true'].includes(v.toLowerCase()));

export class NotificationPrefsFake implements FeatureModule {
  readonly rows = new Map<string, Prefs>();
  constructor(private readonly ctx: FeatureContext) {}

  route(req: FeatureRequest): HttpResponse | null {
    if (req.path !== '/v1/notification-prefs') return null;
    const band = this.ctx.state(req.user).profile?.age_band;
    const minor = band !== '18p';
    const prefs = this.rows.get(req.user.id) ?? {
      reminder_enabled: true, daily_reminder_at: null, smart_timing: false, streak_saver: false,
      pet_plant_nudges: false, review_due: true, weak_area_alerts: true, daily_challenge: true,
      sleep_review: false, bedtime_review_time: null, focus_timer: true, friends: true,
      exam_alerts: true, news: false, email_reminders: false, quiet_start: minor ? '21:00:00' : '22:00:00',
      quiet_end: '07:00:00', school_hours: minor, focus_until: null, paused: false, adult_only: adultOnly,
    } satisfies Prefs;
    if (req.method === 'PATCH') {
      if (minor && (adultOnly.some((k) => isOn(req.body[k])) || req.body.school_hours === false)) return json(403, { code: 'not_allowed_for_minors' });
      Object.assign(prefs, req.body);
    } else if (req.method !== 'GET') return null;
    this.rows.set(req.user.id, prefs);
    return json(200, minor ? { ...prefs, smart_timing: false, streak_saver: false, pet_plant_nudges: false, sleep_review: false, news: false, school_hours: true } : prefs);
  }
}
