import { createPlanStore, planHttpApi, secondsPerCard, type LocalPlanInput, type PlanStore } from '@smriti/app-core';

import type { SmritiApp } from '../../services/app';
import { PLACEMENT_PLAN_KEY } from '../../services/progress';
import { Reviews } from '../../services/reviews';

/**
 * Today's plan store for one profile (HOME-02, HOME-03; docs/contracts/plan.md). The rules live in
 * app-core (`createPlanStore`, `buildLocalPlan`); this file only wires the device's ports and facts.
 */
export function createMobilePlanStore(app: SmritiApp): PlanStore {
  const { deps } = app;
  return createPlanStore({
    api: planHttpApi({
      fetch: deps.fetch,
      baseUrl: deps.env.API_BASE_URL,
      // A guest gets a plan too: make sure the anonymous session exists first.
      tokens: { getAccessToken: async () => (await app.ensureSession(), app.auth.getAccessToken()) },
      headers: () => ({ 'X-App-Variant': deps.variant.id, 'X-Device-Id': deps.deviceId, 'X-Platform': deps.platform, 'X-App-Version': deps.appVersion ?? '1.0.0' }),
    }),
    storage: deps.stores.storage,
    today: () => app.today(),
    clock: deps.clock,
    isOnline: () => deps.network.isOnline(),
    newId: app.newId,
    localInput: () => localPlanInput(app),
    onChangeSent: (kind, minutes) => app.track('plan_changed', { change_kind: kind, minutes }),
    ...(deps.logger ? { logger: deps.logger } : {}),
  });
}

/**
 * The device facts for the offline plan (learn flow §8): today's review queue (MEM-01 rules), the
 * next topic the student may open (Pro-gated Deep Dives become Quick Revision for free students),
 * and no drill, mock or daily challenge, because those need the server.
 */
export async function localPlanInput(app: SmritiApp): Promise<LocalPlanInput> {
  const { storage } = app.deps.stores;
  const reviews = new Reviews(app);
  const [queue, stats, rows, chosen] = await Promise.all([reviews.queue(), reviews.stats(), storage.topic_status.all(), storage.session_state.get(PLACEMENT_PLAN_KEY)]);
  const locale = app.ui.getState().locale;
  const topics = app.deps.content.topics(locale, app.examProfileId());
  const status = new Map(rows.map((r) => [r.topic_id, r]));
  const pro = app.isPro();
  const level = app.ui.getState().onboarding.level;
  const skipBasics = level === 'basics' || level === 'revising';
  const modeOf = (t: (typeof topics)[number]) => (t.hasDeepDive && (t.freeDeepDive || pro) ? 'deep_dive' : t.hasQuickRevision ? 'quick_revision' : null);
  // Contract rule 2: skip learned topics, and all-depth-1 topics for "basics" and "revising" students.
  const basicOnly = (t: (typeof topics)[number]) => {
    const d = Object.values(t.depth);
    return d.length > 0 && d.every((n) => n === 1);
  };
  const placement = typeof chosen?.data === 'string' ? chosen.data : null;
  const ordered = placement ? [...topics.filter((t) => t.chapterId === placement), ...topics] : topics;
  const next = ordered.find((t) => status.get(t.id)?.status !== 'learned' && !(skipBasics && basicOnly(t)) && modeOf(t) !== null);
  // Everything learned: revise the topic learned longest ago.
  const oldest = next
    ? null
    : (topics
        .filter((t) => t.hasQuickRevision && status.get(t.id)?.status === 'learned')
        .sort((a, b) => status.get(a.id)!.updated_at.localeCompare(status.get(b.id)!.updated_at))[0] ?? null);
  const topic = next ?? oldest;
  const mode = next ? modeOf(next)! : 'quick_revision';
  // Contract "Lesson minutes": card count of the chosen mode's bundle, 20 s a card.
  const cards = topic ? app.deps.content.load(locale, topic.id, mode, app.examProfileId())?.bundle.cards.length : undefined;
  return {
    day: app.today(),
    goalMinutes: app.store.getState().profile?.daily_goal_minutes ?? app.ui.getState().onboarding.dailyGoalMinutes ?? 10,
    reviewsDue: queue.cards.length,
    comebackActive: queue.plan !== null,
    secondsPerCard: secondsPerCard(stats.durations, reviews.config.comeback),
    // Whole minutes, at least 1; 5 with no bundle on the device (contract "Lesson minutes").
    newTopic: topic ? { topicId: topic.id, minutes: cards === undefined ? 5 : Math.max(1, Math.round((cards * 20) / 60)), mode } : null,
    drill: null,
    mock: null,
    dailyChallengeOpen: false,
  };
}
