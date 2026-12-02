/**
 * Today's plan against a real local apps/api: a guest token, `GET /v1/plan/today` mapped through
 * app-core's `mapServerPlan`, then a time change with an Idempotency-Key and its replay.
 * Skipped unless SMRITI_LIVE_API is set.
 */
import { mapServerPlan, planHttpApi } from '@smriti/app-core';

import { createTestApp } from '../harness';
import { nodeFetch } from './node-fetch';

const BASE = process.env.SMRITI_LIVE_API;
const live = BASE ? describe : describe.skip;
const EXAM = process.env.SMRITI_LIVE_MOCK_EXAM ?? 'fx-exam-2027';

live("today's plan against the real API", () => {
  it('reads the plan and changes the time', async () => {
    const { app } = createTestApp({ variant: 'all', now: Date.now(), live: { baseUrl: BASE!, fetch: nodeFetch } });
    await app.boot();
    await app.ensureSession();
    await app.chooseLocale('en');
    await app.answerGoal([EXAM], null);
    await app.answerBirthYear(2007);
    await app.setDailyGoal(10, false);
    await app.syncNow();

    const api = planHttpApi({ fetch: nodeFetch, baseUrl: BASE!, tokens: { getAccessToken: () => app.auth.getAccessToken() }, headers: () => ({ 'X-Device-Id': app.deps.deviceId, 'X-App-Variant': 'all' }) });
    const wire = await api.today();
    const plan = mapServerPlan(wire);
    console.log('plan', JSON.stringify({ day: plan.day, items: plan.items.map((i) => i.id), minutes: plan.minutes, options: plan.timeOptions }));
    expect(plan.source).toBe('server');
    expect(plan.items.length).toBe(wire.items.length);

    const minutes = (wire.time_options ?? [5, 10, 20, 30]).find((n) => n !== wire.minutes)!;
    const key = app.newId();
    const changed = await api.change({ kind: 'time', minutes }, key);
    expect(changed.minutes).toBe(minutes);
    expect(changed.goal_minutes).toBe(wire.goal_minutes);
    const replay = await api.change({ kind: 'time', minutes }, key);
    expect(replay).toEqual(changed);

    // The app's own store reads the same plan.
    const loaded = await app.planStore.getState().load();
    expect(loaded?.minutes).toBe(minutes);
  });
});
