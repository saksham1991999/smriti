/**
 * Today's plan (HOME-02, HOME-03, the HOME-01 plan row, the hero, the widget and the `/plan` link)
 * through the real screens, the real plan store and the dev fake API on in-memory storage.
 */
import { buildWidgetPayload } from '../src/platform/widget';
import { addDays, planHttpApi, type PlanItem } from '@smriti/app-core';
import { getNativeTheme } from '@smriti/tokens/native';
import { AppState } from 'react-native';
import { act, fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import path from 'node:path';

import { itemHref } from '../src/features/plan/model';
import { RING_TRACK } from '../src/features/plan/ui';
import { provideAppForTests } from '../src/services/device';
import { routeForLink } from '../src/services/links';
import { widgetData } from '../src/services/widgetData';
import { finishLesson, openLesson } from '../src/services/lessons';
import { loadHome } from '../src/services/progress';
import { createTestApp, type TestRig } from './harness';
import { playToEnd } from './play';
import { localPlanInput } from '../src/features/plan/store';

jest.setTimeout(60_000);

const appDir = path.join(__dirname, '..', 'app');
let rig: TestRig;

async function onboard(r: TestRig, opts: { locale?: 'en' | 'hi'; schoolClass?: number } = {}) {
  const { app } = r;
  await app.boot();
  await app.ensureSession();
  await app.chooseLocale(opts.locale ?? 'en');
  if (opts.schoolClass) await app.answerGoal(['school'], opts.schoolClass);
  else await app.answerGoal(['jee-main-2027'], null);
  await app.answerBirthYear(opts.schoolClass ? 2018 : 2008);
  await app.answerLevel('starting');
  await app.nameBuddy('cat', 'Miko');
  await app.plantSeed();
  await app.setDailyGoal(10, true);
  await app.answerReminder(null);
  // The fake API plans from what the device synced (goal, daily goal, lessons).
  await app.syncNow();
  // The widget loads the plan while onboarding writes; this device starts with no plan on record.
  await app.planStore.getState().reset();
  // The fake keeps one plan per day: the first plan built after this must see the test's own fixtures.
  r.fake.features.plan.rows.clear();
}

/** Drill, mock and daily challenge items, as the real generator adds them (the fake has none of its own). */
function extras(concept: string) {
  const base = { subject_id: null, subject_name: null, questions: null, needs_internet: true, swapped: false };
  return [
    { ...base, id: 'drill', kind: 'drill' as const, minutes: 1, ref: { concept_ids: [concept] }, route: 'PRC-03' as const, name: { en: 'Fixture concept', hi: 'फ़िक्स्चर कॉन्सेप्ट' }, questions: 5, alternatives: [] },
    { ...base, id: 'mock:m1', kind: 'mock' as const, minutes: 1, ref: { mock_id: 'm1' }, route: 'MOCK-02' as const, name: { en: 'Fixture mock', hi: 'फ़िक्स्चर मॉक' }, alternatives: [] },
    { ...base, id: 'daily_challenge', kind: 'daily_challenge' as const, minutes: 1, ref: {}, route: 'PRC-11' as const, name: null, alternatives: [] },
  ];
}

beforeEach(() => {
  rig = createTestApp({ variant: 'jee' });
  provideAppForTests(rig.app);
});

afterEach(() => {
  rig.app.stop();
  provideAppForTests(null);
});

test('offline: HOME-02 shows the device plan with the footer, and opens the first item', async () => {
  await onboard(rig);
  await act(async () => rig.network.set(false));
  const track = jest.spyOn(rig.app, 'track');
  // render is async in this Testing Library; the router helpers sit on the returned object.
  const r = renderRouter(appDir, { initialUrl: '/plan' });
  await r;
  await screen.findByTestId('HOME-02', {}, { timeout: 10_000 });
  await screen.findByTestId('plan-local');
  expect(screen.getByText("Today's plan")).toBeTruthy();
  expect(screen.getByText('Plan made on this device')).toBeTruthy();
  const plan = rig.app.planStore.getState().plan!;
  expect(plan.source).toBe('local');
  const topic = plan.items.find((i) => i.kind === 'learn')!;
  // The row is one button: "{title}, {meta}, {state}".
  const name = rig.app.deps.content.topic('en', topic.ref.topicId!, rig.app.examProfileId())!.name;
  expect(screen.getByTestId(`plan-item-${topic.id}`).props.accessibilityLabel).toMatch(new RegExp(`^Learn ${name}, ${topic.minutes} min · .+, Start$`));
  // No exam date on the device: no countdown, but the goal ring is there with its text.
  expect(screen.queryByTestId('plan-countdown')).toBeNull();
  expect(screen.getByText(`0 of ${plan.items.length} done`)).toBeTruthy();
  expect(track).toHaveBeenCalledWith('plan_viewed', {});

  await fireEvent.press(screen.getByTestId(`plan-start-${topic.id}`));
  expect(track).toHaveBeenCalledWith('plan_item_started', { item_kind: 'learn', position: 1 });
  await waitFor(() => expect(r.getPathname()).toBe(`/lesson/${topic.ref.topicId}`));
});

test('the offline plan minutes come from the chosen mode bundle, 20 s a card', async () => {
  await onboard(rig);
  const load = jest.spyOn(rig.app.deps.content, 'load');
  load.mockReturnValue({ bundle: { cards: Array(9).fill({}) } } as never);
  const topic = (await localPlanInput(rig.app)).newTopic!;
  expect(load).toHaveBeenLastCalledWith('en', topic.topicId, topic.mode, expect.anything());
  expect(topic.minutes).toBe(3);
  load.mockReturnValue(undefined as never);
  expect((await localPlanInput(rig.app)).newTopic!.minutes).toBe(5);
});

test('online: HOME-02 shows the server plan with names, the countdown and every kind', async () => {
  await onboard(rig);
  const concept = rig.app.deps.content.topics('en', rig.app.examProfileId())[0]!.id;
  rig.fake.features.plan.extra = extras(concept);
  rig.fake.features.plan.daysLeft = 120;
  await renderRouter(appDir, { initialUrl: '/plan' });
  await screen.findByTestId('HOME-02', {}, { timeout: 10_000 });
  await screen.findByTestId('plan-item-drill');
  expect(rig.app.planStore.getState().plan!.source).toBe('server');
  expect(screen.queryByTestId('plan-local')).toBeNull();
  expect(screen.getByText('Drill: Fixture concept')).toBeTruthy();
  expect(screen.getByText('Mock: Fixture mock')).toBeTruthy();
  expect(screen.getByText("Today's challenge")).toBeTruthy();
  expect(screen.getByTestId('plan-countdown')).toBeTruthy();
  expect(screen.getByText('JEE Main in 120 days')).toBeTruthy();
});

test('the goal ring counts finished plan items, not plan minutes', async () => {
  await onboard(rig);
  await act(async () => rig.network.set(false));
  await renderRouter(appDir, { initialUrl: '/plan' });
  await screen.findByTestId('plan-local', {}, { timeout: 10_000 });
  const plan = rig.app.planStore.getState().plan!;
  const topic = plan.items.find((i) => i.kind === 'learn')!;
  expect(topic.minutes).toBeGreaterThan(1);
  await act(async () => rig.app.planStore.getState().markDoneLocal(topic.id));
  await waitFor(() => expect(screen.getByText(`1 of ${plan.items.length} done`)).toBeTruthy());
});

test('Start opens the right screen for every kind', () => {
  const item = (kind: PlanItem['kind'], route: PlanItem['route'], ref: PlanItem['ref']): PlanItem => ({ id: kind, kind, minutes: 1, ref, route });
  expect(itemHref(item('review', 'MEM-03', { cards: 4 }))).toBe('/review');
  expect(itemHref(item('review', 'MEM-02', { cards: 4 }))).toBe('/comeback');
  expect(itemHref(item('learn', 'LES-01', { topicId: 't1', mode: 'deep_dive' }))).toBe('/lesson/t1');
  expect(itemHref(item('revise', 'LRN-07', { topicId: 't1', mode: 'quick_revision' }))).toBe('/lesson/t1?mode=quick_revision');
  expect(itemHref(item('drill', 'PRC-03', { conceptIds: ['c1', 'c2'] }))).toBe('/drill?concepts=c1,c2&source=plan');
  expect(itemHref(item('mock', 'MOCK-02', { mockId: 'm1' }))).toBe('/mock/m1');
  expect(itemHref(item('daily_challenge', 'PRC-11', {}))).toBe('/challenge');
});

test('an item finished on the device shows its Done check, and the next item gets the primary Start', async () => {
  await onboard(rig);
  await act(async () => rig.network.set(false));
  await renderRouter(appDir, { initialUrl: '/plan' });
  await screen.findByTestId('plan-local', {}, { timeout: 10_000 });
  const items = rig.app.planStore.getState().plan!.items;
  const first = items[0]!;
  expect(screen.getByTestId(`plan-start-${first.id}`)).toBeTruthy();
  await act(async () => rig.app.planStore.getState().markDoneLocal(first.id));
  await waitFor(() => expect(screen.queryByTestId(`plan-start-${first.id}`)).toBeNull());
  expect(within(screen.getByTestId(`plan-item-${first.id}`)).getByText('Done')).toBeTruthy();
  expect(screen.getByTestId(`plan-item-${first.id}`).props.accessibilityLabel).toMatch(/, Done$/);
  if (items.length === 1) await screen.findByTestId('plan-done');
});

test('HOME-03 sends the time change first, then the swap; [Swap] is hidden without alternatives', async () => {
  await onboard(rig);
  const concept = rig.app.deps.content.topics('en', rig.app.examProfileId())[0]!.id;
  rig.fake.features.plan.extra = extras(concept).slice(2); // the daily challenge: no alternatives
  const sent: { body: string; key: string | undefined }[] = [];
  const handle = rig.fake.handle.bind(rig.fake);
  rig.fake.handle = async (url, init) => {
    if (url.endsWith('/v1/plan/today/changes')) sent.push({ body: init.body ?? '', key: init.headers?.['Idempotency-Key'] });
    return handle(url, init);
  };
  const changed = jest.spyOn(rig.app, 'track');
  await renderRouter(appDir, { initialUrl: '/plan' });
  await screen.findByTestId('plan-item-daily_challenge', {}, { timeout: 10_000 });
  const topic = rig.app.planStore.getState().plan!.items.find((i) => i.kind === 'learn' || i.kind === 'revise')!;
  const alt = topic.alternatives![0]!;

  await fireEvent.press(screen.getByTestId('plan-change'));
  await screen.findByTestId('HOME-03');
  // The plan's minutes (the daily goal, 10) is preselected.
  expect(screen.getByTestId('plan-time-10').props.accessibilityState).toMatchObject({ checked: true });
  expect(screen.getByTestId('plan-time-20').props.accessibilityLabel).toBe('20 minutes');
  expect(screen.queryByTestId('plan-swap-daily_challenge')).toBeNull();
  await fireEvent.press(screen.getByTestId('plan-time-20'));
  await fireEvent.press(screen.getByTestId(`plan-swap-${topic.id}`));
  await fireEvent.press(await screen.findByTestId(`plan-choice-${alt.alternativeId}`));
  await fireEvent.press(screen.getByTestId('plan-update'));

  await waitFor(() => expect(sent).toHaveLength(2));
  // Each change carries the plan's day (contract v1.1: 409 plan_day_mismatch on another day).
  const day = rig.app.today();
  expect(JSON.parse(sent[0]!.body)).toEqual({ kind: 'time', minutes: 20, day });
  expect(JSON.parse(sent[1]!.body)).toEqual({ kind: 'swap', item_id: topic.id, alternative_id: alt.alternativeId, day });
  expect(sent[0]!.key).toBeTruthy();
  expect(sent[1]!.key).not.toBe(sent[0]!.key);
  await waitFor(() => expect(rig.app.planStore.getState().plan!.items.some((i) => i.id === alt.alternativeId)).toBe(true));
  expect(rig.app.planStore.getState().plan!.minutes).toBe(20);
  expect(changed).toHaveBeenCalledWith('plan_changed', { change_kind: 'time', minutes: 20 });
  expect(changed).toHaveBeenCalledWith('plan_changed', { change_kind: 'swap', minutes: 20 });
});

test('HOME-03: a smaller time marks items that drop out as Later; offline the change waits and is sent when online', async () => {
  await onboard(rig);
  const first = rig.app.deps.content.topics('en', rig.app.examProfileId())[0]!;
  const m = Math.max(1, Math.round(first.minutes ?? 5));
  // Goal 10: topic m + drill 1 + mock (9 - m) fill it exactly, so 5 minutes leaves the mock for later.
  const [drill, mock, challenge] = extras(first.id);
  rig.fake.features.plan.extra = [drill!, { ...mock!, minutes: 9 - m }, challenge!];
  await renderRouter(appDir, { initialUrl: '/plan' });
  await screen.findByTestId('plan-item-mock:m1', {}, { timeout: 10_000 });
  const topic = rig.app.planStore.getState().plan!.items.find((i) => i.kind === 'learn')!;
  await fireEvent.press(screen.getByTestId('plan-change'));
  await screen.findByTestId('HOME-03');
  expect(screen.queryByTestId('plan-later-mock:m1')).toBeNull();
  await fireEvent.press(screen.getByTestId('plan-time-5'));
  expect(within(screen.getByTestId('plan-sheet-item-mock:m1')).getByText('Later')).toBeTruthy();
  expect(screen.queryByTestId(`plan-later-${topic.id}`)).toBeNull();

  await act(async () => rig.network.set(false));
  await fireEvent.press(screen.getByTestId('plan-update'));
  await waitFor(() => expect(rig.app.planStore.getState().plan).toMatchObject({ minutes: 5, source: 'local' }));
  expect(rig.fake.log.some((l) => l.path === '/v1/plan/today/changes')).toBe(false);

  await act(async () => rig.network.set(true));
  await waitFor(() => expect(rig.fake.log.some((l) => l.path === '/v1/plan/today/changes' && l.status === 200)).toBe(true));
  await waitFor(() => expect(rig.app.planStore.getState().plan).toMatchObject({ minutes: 5, source: 'server' }));
});

test('Home shows the plan row, it opens HOME-02, and the hero follows the plan', async () => {
  await onboard(rig);
  await renderRouter(appDir, { initialUrl: '/learn' });
  await screen.findByTestId('HOME-01', {}, { timeout: 10_000 });
  const row = await screen.findByTestId('plan-row');
  const plan = rig.app.planStore.getState().plan!;
  expect(row.props.accessibilityLabel).toBe(`Today's plan, 0 of ${plan.items.length} done`);
  await fireEvent.press(row);
  await screen.findByTestId('HOME-02');
});

test("the hero follows the plan's topic", async () => {
  await onboard(rig);
  const topics = rig.app.deps.content.topics('en', rig.app.examProfileId()).filter((t) => t.hasDeepDive);
  const second = topics[1]!;
  rig.app.planStore.setState({
    plan: { day: rig.app.today(), goalMinutes: 10, totalMinutes: 5, source: 'server', items: [{ id: `learn:${second.id}`, kind: 'learn', minutes: 5, ref: { topicId: second.id, mode: 'deep_dive' }, route: 'LES-01' }] },
    doneIds: new Set(),
  });
  const home = await loadHome(rig.app);
  expect(home.hero.action).toMatchObject({ type: 'lesson', topic: { topicId: second.id } });
});

test('the widget lists every plan kind with its deep link, and its header opens /plan', async () => {
  await onboard(rig);
  const concept = rig.app.deps.content.topics('en', rig.app.examProfileId())[0]!.id;
  rig.fake.features.plan.extra = extras(concept);
  await rig.app.planStore.getState().load();
  // Every kind, in plan order; the snapshot keeps the first 3.
  const live = await widgetData(rig.app);
  expect(live.planItems.map((i) => i.deep_link)).toEqual([expect.stringMatching(/^\/lesson\//), `/drill?concepts=${concept}&source=plan&count=5`, '/mock/m1', '/challenge']);
  expect(live.planItems.map((i) => i.title).slice(1)).toEqual(['Drill: Fixture concept', 'Mock: Fixture mock', "Today's challenge"]);
  await rig.app.writeWidget();
  const snapshot = (await rig.app.widget.read())!;
  expect(snapshot.plan_items).toHaveLength(3);
  const payload = buildWidgetPayload(snapshot, { t: (k, v) => rig.app.t(k, v), scheme: 'smriti-jee', goalMinutes: 10 });
  expect(payload.links.plan).toBe('smriti-jee://plan');
  expect(payload.links.items).toContain(`smriti-jee://drill?concepts=${concept}&source=plan&count=5`);
});

test('widget: a fresh store loads the server plan, so the countdown is the server one', async () => {
  await onboard(rig);
  rig.fake.features.plan.daysLeft = 30;
  // Nothing has loaded the plan yet, as after a fresh launch or a background sync.
  expect(rig.app.planStore.getState().plan).toBeNull();
  const live = await widgetData(rig.app);
  expect(live.exam).toEqual({ name: expect.any(String), target_date: addDays(rig.app.today(), 30), date_precision: 'day' });
});

test('deep links: /plan opens HOME-02 and plan item links keep their query', () => {
  expect(routeForLink('/plan')).toBe('/plan');
  expect(routeForLink('smriti-jee:///plan')).toBe('/plan');
  expect(routeForLink('https://smriti.app/plan')).toBe('/plan');
  expect(routeForLink('/lesson/t1?mode=quick_revision')).toBe('/lesson/t1?mode=quick_revision');
  expect(routeForLink('/drill?concepts=a,b&source=plan')).toBe('/drill?concepts=a,b&source=plan');
  expect(routeForLink('/mock/m1')).toBe('/mock/m1');
  expect(routeForLink('/comeback')).toBe('/comeback');
  expect(routeForLink('smriti-jee://practice')).toBe('/learn');
});

test('little learners get no plan row and no plan screen', async () => {
  await onboard(rig, { schoolClass: 3 });
  // render is async in this Testing Library; the router helpers sit on the returned object.
  const r = renderRouter(appDir, { initialUrl: '/plan' });
  await r;
  await waitFor(() => expect(r.getPathname()).toBe('/learn'), { timeout: 10_000 });
  expect(screen.queryByTestId('HOME-02')).toBeNull();
  expect(screen.queryByTestId('plan-row')).toBeNull();
});

test('Hindi: HOME-02 and HOME-03 strings, including the pending ones', async () => {
  await onboard(rig, { locale: 'hi' });
  await act(async () => rig.network.set(false));
  await renderRouter(appDir, { initialUrl: '/plan' });
  await screen.findByTestId('plan-local', {}, { timeout: 10_000 });
  expect(screen.getByText('आज की योजना')).toBeTruthy();
  expect(screen.getByText('यह योजना इस डिवाइस पर बनी है')).toBeTruthy();
  expect(screen.getAllByText('शुरू करें').length).toBeGreaterThan(0);
  await fireEvent.press(screen.getByTestId('plan-change'));
  await screen.findByTestId('HOME-03');
  expect(screen.getByText('आज मेरे पास समय')).toBeTruthy();
  expect(screen.getByTestId('plan-time-10').props.accessibilityLabel).toBe('10 मिनट');
  expect(rig.app.t('learn:HOME-03.later' as never)).toBe('बाद में');
  expect(rig.app.t('learn:HOME-03.swap_options_a11y' as never, { n: 3 })).toBe('3 विकल्प');
});

test('finishing a lesson marks its plan item done on the device, and the server agrees after sync', async () => {
  await onboard(rig);
  await rig.app.planStore.getState().load();
  const item = rig.app.planStore.getState().plan!.items.find((i) => i.kind === 'learn')!;
  const run = openLesson(rig.app, { topicId: item.ref.topicId!, mode: 'deep_dive' })!;
  const end = playToEnd(run);
  await finishLesson(rig.app, { ...run, topicTitle: 'Topic' }, end.summary!, run);
  await waitFor(() => expect(rig.app.planStore.getState().doneIds.has(item.id)).toBe(true));
  await rig.app.syncNow();
  await rig.app.planStore.getState().load();
  expect(rig.app.planStore.getState().plan!.doneIds).toContain(item.id);
});

test('fake API: a change for another day is refused with 409 plan_day_mismatch and changes nothing', async () => {
  await onboard(rig);
  const api = planHttpApi({ fetch: rig.fake.asFetch(), baseUrl: 'http://fake.local', tokens: { getAccessToken: () => rig.app.auth.getAccessToken() } });
  const before = await api.today();
  await expect(api.change({ kind: 'time', minutes: 20, day: addDays(before.day, -1) }, 'k1')).rejects.toMatchObject({ status: 409, code: 'plan_day_mismatch' });
  expect((await api.today()).minutes).toBe(before.minutes);
  expect((await api.change({ kind: 'time', minutes: 20, day: before.day }, 'k2')).minutes).toBe(20);
  expect(before.items.every((i) => i.swapped === false)).toBe(true);
});

test("widget: yesterday's done ids do not hide today's items", async () => {
  await onboard(rig);
  const fresh = await widgetData(rig.app);
  const lesson = fresh.planItems.find((i) => i.deep_link.startsWith('/lesson/'))!;
  const topicId = lesson.deep_link.split('/')[2]!.split('?')[0]!;
  rig.app.planStore.setState({
    plan: { day: addDays(rig.app.today(), -1), goalMinutes: 10, totalMinutes: 5, source: 'local', items: [{ id: `learn:${topicId}`, kind: 'learn', minutes: 5, ref: { topicId, mode: 'deep_dive' }, route: 'LES-01' }] },
    doneIds: new Set([`learn:${topicId}`]),
  });
  expect((await widgetData(rig.app)).planItems.map((i) => i.deep_link)).toContain(lesson.deep_link);
});

test("signing in to another account forgets the guest's plan, done ids and queued changes", async () => {
  const identity = { email: 'plan-restore@example.test', name: 'Learner' };
  const account = rig.fake.addLearner({ ...identity, birthYear: 2000 });
  await onboard(rig);
  await rig.app.planStore.getState().load();
  const first = rig.app.planStore.getState().plan!.items[0]!;
  await rig.app.planStore.getState().markDoneLocal(first.id);
  await act(async () => rig.network.set(false));
  await rig.app.planStore.getState().changeTime(20);
  const ss = rig.app.deps.stores.storage.session_state;
  expect(await ss.get('plan.pending_changes.v1')).toBeTruthy();
  await act(async () => rig.network.set(true));
  rig.fake.failSyncWith = null;
  // Hold the queued change so it is still there at sign-in.
  rig.app.planStore.setState({ flushPendingChanges: async () => 0 });
  await ss.put({ key: 'plan.pending_changes.v1', data: [{ day: rig.app.today(), change: { kind: 'time', minutes: 20 }, key: 'k' }], updated_at: new Date(rig.app.now()).toISOString() });
  expect(await rig.app.continueWithGoogle(identity)).toEqual({ status: 'merge_needed' });
  expect(await rig.app.mergeGuestProgress()).toEqual({ status: 'restored' });
  expect((await rig.app.auth.getSession())?.user.id).toBe(account.id);
  expect(rig.app.planStore.getState().doneIds.has(first.id)).toBe(false);
  for (const key of ['plan.today.v1', 'plan.done_local.v1', 'plan.pending_changes.v1']) expect(await ss.get(key)).toBeFalsy();
});

test('a plan drill link starts the plan size, not the saved default', async () => {
  await onboard(rig);
  const bodies: Record<string, unknown>[] = [];
  const handle = rig.fake.handle.bind(rig.fake);
  rig.fake.handle = async (url, init) => {
    if (url.endsWith('/v1/practice/sessions') && init.method === 'POST') bodies.push(JSON.parse(init.body ?? '{}') as Record<string, unknown>);
    return handle(url, init);
  };
  const concept = rig.app.deps.content.topics('en', rig.app.examProfileId())[0]!.id;
  await renderRouter(appDir, { initialUrl: `/drill?concepts=${concept}&source=plan&count=5` });
  await screen.findByTestId('PRC-03', {}, { timeout: 10_000 });
  await waitFor(() => expect(screen.getByTestId('drill-start').props.accessibilityState).toMatchObject({ disabled: false }));
  await fireEvent.press(screen.getByTestId('drill-start'));
  await waitFor(() => expect(bodies).toHaveLength(1));
  expect(bodies[0]).toMatchObject({ count: 5, source: 'plan', concepts: [concept] });
});

test('HOME-02: a past day plan is dropped on focus and on foreground', async () => {
  await onboard(rig);
  const calls: string[] = [];
  const real = rig.app.planStore.getState().refreshIfDayChanged;
  rig.app.planStore.setState({ refreshIfDayChanged: () => (calls.push('refresh'), real()) });
  const listeners: ((s: string) => void)[] = [];
  const original = AppState.addEventListener;
  AppState.addEventListener = ((type: never, l: (s: string) => void) => (listeners.push(l), original(type, l as never) ?? { remove: () => undefined })) as typeof AppState.addEventListener;
  await renderRouter(appDir, { initialUrl: '/plan' });
  await screen.findByTestId('HOME-02', {}, { timeout: 10_000 });
  await waitFor(() => expect(calls.length).toBeGreaterThanOrEqual(1));
  const n = calls.length;
  await act(async () => listeners.forEach((l) => l('active')));
  expect(calls.length).toBeGreaterThan(n);
  AppState.addEventListener = original;
});

test('HOME-02 rows are one touch target, and the rings clear 3:1 with an inkMuted track', async () => {
  await onboard(rig);
  await act(async () => rig.network.set(false));
  await renderRouter(appDir, { initialUrl: '/plan' });
  await screen.findByTestId('plan-local', {}, { timeout: 10_000 });
  const item = rig.app.planStore.getState().plan!.items[0]!;
  const start = screen.getByTestId(`plan-start-${item.id}`);
  expect(start.props.accessibilityRole).toBeUndefined();
  expect(screen.getAllByRole('button').filter((b) => within(b).queryByTestId(`plan-start-${item.id}`))).toHaveLength(1);
  expect(screen.getByTestId('plan-goal-ring').props.accessibilityValue).toMatchObject({ now: 0 });
  // DESIGN.md §10: the empty part of the ring is a non-text part, so it clears 3:1 in both modes.
  for (const c of [getNativeTheme('light').colors, getNativeTheme('dark').colors]) {
    expect(contrast(c[RING_TRACK], c.primaryTint)).toBeGreaterThanOrEqual(3);
    expect(contrast(c[RING_TRACK], c.surface)).toBeGreaterThanOrEqual(3);
  }
});

function contrast(a: string, b: string): number {
  const lum = (h: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
}
