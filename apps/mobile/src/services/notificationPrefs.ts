import type { components } from '@smriti/api-client';
import { defaultQuietHours } from '@smriti/app-core';
import { createStore } from 'zustand/vanilla';

import { unwrap } from './api';
import type { SmritiApp } from './app';

type Prefs = components['schemas']['NotificationPrefs'];
type Patch = components['schemas']['NotificationPrefsPatch'];
type Saved = { owner: string | null; prefs: Prefs; pending: Patch };
const KEY = 'notification-prefs.v1';
const adultOnly = ['smart_timing', 'streak_saver', 'pet_plant_nudges', 'sleep_review', 'news'];

function defaults(app: SmritiApp, reminderAt: string | null): Prefs {
  const audience = app.audience();
  const quiet = defaultQuietHours(audience, app.flags);
  return {
    reminder_enabled: reminderAt !== null, daily_reminder_at: reminderAt,
    smart_timing: false, streak_saver: false, pet_plant_nudges: false,
    review_due: true, weak_area_alerts: true, daily_challenge: true, sleep_review: false,
    bedtime_review_time: null, focus_timer: true, friends: true, exam_alerts: true,
    news: false, email_reminders: false, quiet_start: quiet.start, quiet_end: quiet.end,
    school_hours: audience !== 'adult', focus_until: null, paused: false, adult_only: adultOnly,
  };
}

/** Durable device copy plus unsent changes. A server response never overwrites a newer local edit. */
export class NotificationPreferences {
  readonly state = createStore<{ prefs: Prefs | null; pending: boolean; error: boolean }>(() => ({ prefs: null, pending: false, error: false }));
  private saved: Saved | null = null;
  private writing: Promise<void> = Promise.resolve();
  private syncing: Promise<void> | null = null;
  private generation = 0;

  constructor(private readonly app: SmritiApp) {}

  async init(): Promise<void> {
    const raw = await this.app.deps.stores.kv.get(KEY);
    try { this.saved = raw ? JSON.parse(raw) as Saved : null; } catch { this.saved = null; }
    const owner = this.app.store.getState().session.userId;
    const wrongOwner = Boolean(this.saved?.owner && owner && this.saved.owner !== owner);
    if (wrongOwner) this.saved = null;
    if (!this.saved?.prefs || !this.saved.pending) {
      const reminder = wrongOwner ? null : this.app.ui.getState().onboarding.reminderAt;
      this.saved = { owner: this.app.store.getState().session.userId, prefs: defaults(this.app, reminder), pending: reminder ? { reminder_enabled: true, daily_reminder_at: reminder } : {} };
    }
    this.publish();
    await this.persist();
  }

  private publish(error = false): void {
    this.state.setState({ prefs: this.saved?.prefs ?? null, pending: Object.keys(this.saved?.pending ?? {}).length > 0, error });
  }

  private persist(): Promise<void> {
    const text = JSON.stringify(this.saved);
    this.writing = this.writing.catch(() => undefined).then(() => this.app.deps.stores.kv.set(KEY, text));
    return this.writing;
  }

  async update(patch: Patch): Promise<void> {
    if (!this.saved) await this.init();
    const saved = this.saved!;
    saved.prefs = { ...saved.prefs, ...patch } as Prefs;
    saved.pending = { ...saved.pending, ...patch };
    this.publish();
    try {
      await this.persist();
      await this.app.refreshReminders();
    } catch (error) {
      this.publish(true);
      throw error;
    }
    void this.sync();
  }

  async retry(): Promise<void> {
    try {
      await this.persist();
      await this.app.refreshReminders();
      this.publish();
      await this.sync();
    } catch {
      this.publish(true);
    }
  }

  sync(): Promise<void> {
    if (!this.syncing) {
      const generation = this.generation;
      const task = this.syncNow().catch(() => { if (generation === this.generation) this.publish(true); }).finally(() => { if (this.syncing === task) this.syncing = null; });
      this.syncing = task;
    }
    return this.syncing;
  }

  private async syncNow(): Promise<void> {
    if (!this.app.deps.network.isOnline()) return;
    const generation = this.generation;
    await this.app.ensureSession();
    if (generation !== this.generation || !(await this.app.auth.getAccessToken())) return;
    const owner = this.app.store.getState().session.userId;
    if (!owner || !this.saved) return;
    if (this.saved.owner && this.saved.owner !== owner) {
      this.saved = { owner, prefs: defaults(this.app, null), pending: {} };
    } else this.saved.owner = owner;
    this.publish();
    await this.persist();
    try {
      for (;;) {
        while (generation === this.generation && this.saved && Object.keys(this.saved.pending).length) {
          const sent = { ...this.saved.pending };
          const remote = await unwrap(this.app.api.PATCH('/v1/notification-prefs', { body: sent }));
          if (generation !== this.generation || !this.saved || this.app.store.getState().session.userId !== owner) return;
          for (const key of Object.keys(sent) as (keyof Patch)[]) {
            if (this.saved.pending[key] === sent[key]) delete this.saved.pending[key];
          }
          this.saved.prefs = { ...remote, ...this.saved.pending } as Prefs;
          this.publish();
          await this.persist();
        }
        if (generation !== this.generation || this.app.store.getState().session.userId !== owner) return;
        const remote = await unwrap(this.app.api.GET('/v1/notification-prefs'));
        if (generation !== this.generation || !this.saved || this.app.store.getState().session.userId !== owner) return;
        this.saved.prefs = { ...remote, ...this.saved.pending } as Prefs;
        this.publish();
        await this.persist();
        await this.app.refreshReminders();
        // A local edit can arrive while the GET is in flight.
        if (!Object.keys(this.saved.pending).length) break;
      }
    } catch {
      if (generation === this.generation) this.publish(true);
    }
  }

  async clear(): Promise<void> {
    this.generation++;
    this.syncing = null;
    this.saved = null;
    this.state.setState({ prefs: null, pending: false, error: false });
    await this.writing.catch(() => undefined);
    await this.app.deps.stores.kv.delete(KEY);
  }
}

const instances = new WeakMap<SmritiApp, NotificationPreferences>();
export function notificationPreferences(app: SmritiApp): NotificationPreferences {
  let prefs = instances.get(app);
  if (!prefs) { prefs = new NotificationPreferences(app); instances.set(app, prefs); }
  return prefs;
}
