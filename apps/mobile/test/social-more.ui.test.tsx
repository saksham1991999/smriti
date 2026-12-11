/**
 * The social gaps closed on mobile, through the real screens on the dev fake API: the invite QR
 * (SOC-05 My QR), SOC-03 username, SOC-09 week result, SOC-10 leaderboards, SOC-17 countdown,
 * SOC-25 Duo detail, the SOC-01 activity feed, and SOC-02 sending a teen to AUTH-18.
 */
import { fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import path from 'node:path';

import { duelQuestionsFrom } from '../src/dev/duelQuestions';
import { qrPath } from '../src/features/social/QrCode';
import { startDuel } from '../src/features/social/services';
import { provideAppForTests } from '../src/services/device';
import { createTestApp, type TestRig } from './harness';
import { onboardAdult } from './features.helpers';
import { json } from '../src/dev/fake-api/http';

jest.setTimeout(90_000);

const appDir = path.join(__dirname, '..', 'app');
const FRIENDS = { 'feature.friends': true };
let rig: TestRig;

beforeEach(() => {
  rig = createTestApp({ variant: 'all' });
  provideAppForTests(rig.app);
});

afterEach(() => {
  rig.app.stop();
  provideAppForTests(null);
});

/** Meera (an adult, signed in, 20 XP this week) and her friend Ravi (45 XP). */
async function setUp(r: TestRig) {
  await onboardAdult(r, FRIENDS);
  const { app, fake } = r;
  expect((await app.continueWithGoogle({ email: 'meera@example.com', name: 'Meera Iyer' })).status).toBe('linked');
  await app.record('lesson_completed', { topic_id: 'fx.chapter-a.topic-a', mode: 'deep_dive', cards_seen: 6, correct: 4, total: 5, ms_total: 6 * 60_000, xp: 20 });
  await app.syncNow();
  const ravi = fake.addLearner({ name: 'Ravi Kumar', email: 'ravi@example.com', birthYear: 2005, species: 'dog', petName: 'Sheru', lessonsXp: [30, 15] });
  const me = app.store.getState().session.userId!;
  fake.features.social.befriend(me, ravi.id);
  return { me, ravi };
}

test('the QR is a real code for the invite link (finder pattern, quiet zone), shown on SOC-04', async () => {
  const qr = qrPath('https://smriti.app/f/FAB12');
  // A version-1+ code is at least 21 modules wide, plus 4 quiet modules on each side.
  expect(qr.size).toBeGreaterThanOrEqual(29);
  // The top-left finder pattern starts dark at module (0, 0), drawn at (4, 4).
  expect(qr.d.startsWith('M4 4h1v1h-1z')).toBe(true);
  await setUp(rig);
  await renderRouter(appDir, { initialUrl: '/social/add' });
  expect(await screen.findByTestId('soc05-qr', {}, { timeout: 10_000 })).toBeTruthy();
  expect(screen.getByText('Ask your friend to scan this')).toBeTruthy();
});

test('SOC-10 ranks friends by week XP, and says why the school board is empty', async () => {
  await setUp(rig);
  await renderRouter(appDir, { initialUrl: '/social/leaderboards' });
  await screen.findByTestId('soc10-rows', {}, { timeout: 10_000 });
  expect(screen.getByTestId('soc10-row-1')).toHaveTextContent(/Ravi Kumar/);
  expect(screen.getByTestId('soc10-my-rank')).toHaveTextContent('Your rank: #2');
  await fireEvent.press(screen.getByText('School'));
  expect(await screen.findByTestId('soc10-reason')).toHaveTextContent('Pick your school to see this board');
});

test('SOC-09 says when there is no result yet', async () => {
  await setUp(rig);
  await renderRouter(appDir, { initialUrl: '/social/league-result' });
  expect(await screen.findByTestId('soc09-title', {}, { timeout: 10_000 })).toHaveTextContent('No result from last week yet.');
});

/** `scope/period` for each board request the fake answered. */
const boardRequests = (handle: jest.SpyInstance) =>
  handle.mock.calls
    .map(([url]) => new URL(String(url), 'http://fake.local'))
    .filter((u) => u.pathname === '/v1/leaderboards')
    .map((u) => `${u.searchParams.get('scope')}/${u.searchParams.get('period')}`);

test('SOC-10 offers All time on the all-India board only, and asks for the week on other boards', async () => {
  await setUp(rig);
  const handle = jest.spyOn(rig.fake, 'handle');
  await renderRouter(appDir, { initialUrl: '/social/leaderboards' });
  await screen.findByTestId('soc10-rows', {}, { timeout: 10_000 });
  expect(screen.queryByText('All time')).toBeNull();
  await fireEvent.press(screen.getByText('All India'));
  await fireEvent.press(await screen.findByText('All time'));
  await fireEvent.press(screen.getByText('City'));
  expect(screen.queryByText('All time')).toBeNull();
  await waitFor(() => expect(boardRequests(handle)).toContain('city/week'));
  expect(boardRequests(handle)).toContain('all_india/all_time');
  expect(boardRequests(handle)).not.toContain('city/all_time');
});

test("SOC-10 says the board is not ready when it fails to load, not that duels need internet", async () => {
  await setUp(rig);
  const handle = rig.fake.handle.bind(rig.fake);
  jest.spyOn(rig.fake, 'handle').mockImplementation((url, init) => (new URL(url, 'http://fake.local').pathname === '/v1/leaderboards' ? Promise.resolve(json(500, { code: 'unavailable' })) : handle(url, init)));
  await renderRouter(appDir, { initialUrl: '/social/leaderboards' });
  expect(await screen.findByText("This board isn't ready yet.", {}, { timeout: 15_000 })).toBeTruthy();
  expect(screen.queryByText('Duels need internet.')).toBeNull();
});

test('SOC-09 shows no title when the result cannot load and nothing is cached', async () => {
  await setUp(rig);
  const handle = rig.fake.handle.bind(rig.fake);
  jest.spyOn(rig.fake, 'handle').mockImplementation((url, init) => (new URL(url, 'http://fake.local').pathname === '/v1/leagues/result' ? Promise.resolve(json(500, { code: 'unavailable' })) : handle(url, init)));
  await renderRouter(appDir, { initialUrl: '/social/league-result' });
  expect(await screen.findByText('Duels need internet.', {}, { timeout: 15_000 })).toBeTruthy();
  expect(screen.getByTestId('soc09-title')).toHaveTextContent('');
  expect(screen.queryByText('No result from last week yet.')).toBeNull();
});

test('SOC-09 shows last week, opened from SOC-08', async () => {
  const { me } = await setUp(rig);
  rig.fake.features.socialMore.results.set(me, { first_view: true, rank: 3, result: 'promoted', tier_before: 1, tier_now: 2, tier_name: { en: 'Sprout', hi: 'अंकुर' }, week_start: '2026-10-19', xp: 120 });
  await renderRouter(appDir, { initialUrl: '/social/league' });
  await fireEvent.press(await screen.findByTestId('soc08-result', {}, { timeout: 10_000 }));
  expect(await screen.findByTestId('soc09-title')).toHaveTextContent('Welcome to the Sprout League!');
  expect(screen.getByTestId('soc09-line')).toHaveTextContent('#3 · 120 XP');
});

test('SOC-25 shows the Duo, and End Duo ends it on the server', async () => {
  const { me, ravi } = await setUp(rig);
  rig.fake.features.social.duos.push({ id: 'duo-1', a: me, b: ravi.id, status: 'active', at: rig.clock.now });
  await renderRouter(appDir, { initialUrl: '/social/duos' });
  await fireEvent.press(await screen.findByTestId('soc12-open-duo-1', {}, { timeout: 10_000 }));
  await screen.findByTestId('SOC-25');
  expect(screen.getByText('Duo with Ravi Kumar')).toBeTruthy();
  // Ravi studied today, so there is nothing to nudge; a cheer is still offered.
  expect(screen.getByLabelText('Ravi Kumar, Done')).toBeTruthy();
  expect(screen.queryByTestId('soc25-nudge')).toBeNull();
  expect(screen.getByTestId('soc25-cheer')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('soc25-end'));
  await fireEvent.press(within(await screen.findByTestId('soc25-end-confirm')).getByText('End Duo'));
  await waitFor(() => expect(rig.fake.features.social.duos[0]?.status).toBe('ended'));
});

test('SOC-12 keeps the Nudge button outside the Duo card, so a screen reader reaches it', async () => {
  const { me } = await setUp(rig);
  const asha = rig.fake.addLearner({ name: 'Asha Rao', email: 'asha@example.com', birthYear: 2005, lessonsXp: [] });
  rig.fake.features.social.befriend(me, asha.id);
  rig.fake.features.social.duos.push({ id: 'duo-2', a: me, b: asha.id, status: 'active', at: rig.clock.now });
  await renderRouter(appDir, { initialUrl: '/social/duos' });
  expect(await screen.findByTestId('soc12-nudge-duo-2', {}, { timeout: 10_000 })).toBeTruthy();
  // The card is a plain view. Its one button is the open control, which does not contain the nudge.
  expect(screen.getByTestId('soc12-duo-duo-2').props.accessibilityRole).toBeUndefined();
  expect(screen.getByTestId('soc12-open-duo-2').props.accessibilityLabel).toBe('Duo with Asha Rao');
  expect(within(screen.getByTestId('soc12-open-duo-2')).queryByTestId('soc12-nudge-duo-2')).toBeNull();
});

test('SOC-01 friend activity with one preset reaction', async () => {
  const { ravi } = await setUp(rig);
  rig.fake.features.socialMore.feed.push({ id: 'act-1', userId: ravi.id, kind: 'streak_milestone', ref: '7:2026-10-30', at: rig.clock.now });
  await renderRouter(appDir, { initialUrl: '/friends' });
  expect(await screen.findByTestId('soc01-activity-act-1', {}, { timeout: 10_000 })).toHaveTextContent(/Ravi Kumar reached a 7-day streak/);
  // A reaction with no votes shows no count, not 0.
  expect(within(screen.getByTestId('soc01-react-act-1-clap')).queryByText('0')).toBeNull();
  await fireEvent.press(screen.getByTestId('soc01-react-act-1-clap'));
  await waitFor(() => expect(rig.fake.log.some((l) => l.path === '/v1/social/reactions' && l.method === 'POST')).toBe(true));
});

test('SOC-01 a reaction that does not send says so', async () => {
  const { ravi } = await setUp(rig);
  rig.fake.features.socialMore.feed.push({ id: 'act-1', userId: ravi.id, kind: 'streak_milestone', ref: '7:2026-10-30', at: rig.clock.now });
  const handle = rig.fake.handle.bind(rig.fake);
  jest.spyOn(rig.fake, 'handle').mockImplementation((url, init) => (new URL(url, 'http://fake.local').pathname === '/v1/social/reactions' ? Promise.resolve(json(500, { code: 'unavailable' })) : handle(url, init)));
  await renderRouter(appDir, { initialUrl: '/friends' });
  await fireEvent.press(await screen.findByTestId('soc01-react-act-1-clap', {}, { timeout: 10_000 }));
  expect(await screen.findByText("That didn't go through. Try again.", {}, { timeout: 15_000 })).toBeTruthy();
  expect(screen.getByTestId('soc01-toast').props.accessibilityRole).toBe('alert');
});

test('SOC-03: a taken username offers free ones, and Continue saves the pick', async () => {
  const { me, ravi } = await setUp(rig);
  rig.fake.features.social.handles.set('meera', ravi.id);
  await renderRouter(appDir, { initialUrl: '/social/username' });
  await screen.findByTestId('soc03-handle', {}, { timeout: 10_000 });
  await fireEvent.changeText(screen.getByTestId('soc03-handle'), 'Meera');
  await fireEvent.press(screen.getByTestId('soc03-continue'));
  expect(await screen.findByTestId('soc03-line')).toHaveTextContent('Taken. Try one of these:');
  await fireEvent.press(await screen.findByTestId('soc03-idea-meera_1'));
  await fireEvent.press(screen.getByTestId('soc03-continue'));
  await waitFor(() => expect(rig.fake.features.social.handles.get('meera_1')).toBe(me));
});

test('SOC-17 counts down to the server start time before the first question', async () => {
  const { ravi } = await setUp(rig);
  const social = rig.fake.features.social;
  social.questions = duelQuestionsFrom(rig.app, 3);
  const duel = await startDuel(rig.app, { opponentId: ravi.id });
  social.acceptDuelAs(ravi.id, duel.id);
  social.duels.get(duel.id)!.createdAt = rig.clock.now + 3_000;
  await renderRouter(appDir, { initialUrl: `/social/duel/${duel.id}` });
  expect(await screen.findByTestId('soc17-get-ready', {}, { timeout: 10_000 })).toHaveTextContent('Get ready!');
  expect(screen.getByTestId('soc17-seconds')).toHaveTextContent('3');
});

test('a teen without consent sees SOC-02, which opens AUTH-18; nothing social is called first', async () => {
  const { app, fake } = rig;
  fake.flags = FRIENDS;
  await app.boot();
  await app.ensureSession();
  await app.loadConfig();
  await app.chooseLocale('en');
  await app.answerGoal(['school'], 9);
  await app.answerLevel('starting');
  await app.nameBuddy('cat', 'Miko');
  await app.plantSeed();
  await app.setDailyGoal(10, true);
  await app.answerReminder(null);
  expect((await app.continueWithGoogle({ email: 'aarav@example.com', name: 'Aarav' })).status).toBe('linked');
  await renderRouter(appDir, { initialUrl: '/friends' });
  await screen.findByTestId('SOC-02', {}, { timeout: 10_000 });
  expect(fake.log.filter((l) => /^\/v1\/(friends|duos|squads|duels|leagues|shared-decks|leaderboards|social\/(?!gate))/.test(l.path))).toEqual([]);
  await fireEvent.press(screen.getByTestId('soc02-cta'));
  await screen.findByTestId('AUTH-18');
});
