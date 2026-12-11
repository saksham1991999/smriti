import { router } from 'expo-router';
import { fireEvent, renderRouter, screen, within } from 'expo-router/testing-library';
import { createFlags } from '@smriti/config';
import path from 'node:path';

import { LABS } from '../src/content/labs';
import { provideAppForTests } from '../src/services/device';
import { createTestApp, type TestRig } from './harness';

const appDir = path.join(__dirname, '..', 'app');
let rig: TestRig;

beforeEach(() => {
  rig = createTestApp({ variant: 'jee' });
  provideAppForTests(rig.app);
});

afterEach(() => {
  rig.app.stop();
  provideAppForTests(null);
});

test('HOME-05 finds labs and device decks through their scopes', async () => {
  await rig.app.boot();
  await rig.app.ensureSession();
  await rig.app.chooseLocale('en');
  await rig.app.answerGoal(['jee-main-2027'], null);
  await rig.app.answerBirthYear(2008);
  await rig.app.answerLevel('starting');
  await rig.app.nameBuddy('cat', 'Miko');
  await rig.app.plantSeed();
  await rig.app.setDailyGoal(10, true);
  await rig.app.answerReminder(null);

  const lab = LABS[0]!;
  const query = lab.title.en.slice(0, 4);
  const deckTitle = `${lab.title.en} deck`;
  const stamp = new Date().toISOString();
  await rig.app.deps.stores.storage.decks.put({ id: 'deck-1', owner_user_id: null, source: 'user', title: deckTitle, topic_id: null, share_code: null, is_public: false, started_at: null, created_at: stamp, updated_at: stamp, deleted_at: null });
  await rig.app.deps.stores.storage.cards.put({ id: 'card-1', deck_id: 'deck-1', kind: 'basic', front: { en: 'Force' }, back: { en: 'Newton' }, image_asset_id: null, concept_id: null, source_ref: null, created_at: stamp, updated_at: stamp, deleted_at: null });
  rig.network.set(false);
  await renderRouter(appDir, { initialUrl: '/search' });
  await screen.findByTestId('HOME-05');

  await fireEvent.press(within(screen.getByTestId('search-scopes')).getByText('Labs'));
  await fireEvent.changeText(screen.getByTestId('search-input-input'), query);
  expect(await screen.findByTestId(`search-result-lab:${lab.id}`)).toBeTruthy();
  expect(screen.queryByTestId('search-result-deck:deck-1')).toBeNull();

  await fireEvent.changeText(screen.getByTestId('search-input-input'), '');
  await fireEvent.press(within(screen.getByTestId('search-scopes')).getByText('Mine'));
  await fireEvent.changeText(screen.getByTestId('search-input-input'), query);
  const deck = await screen.findByTestId('search-result-deck:deck-1');
  expect(within(deck).getByText('1 card')).toBeTruthy();
  expect(screen.queryByTestId(`search-result-lab:${lab.id}`)).toBeNull();
});

test('HOME-05 finds formulas by their spoken text', async () => {
  await rig.app.boot();
  await rig.app.ensureSession();
  await rig.app.chooseLocale('en');
  await rig.app.answerGoal(['jee-main-2027'], null);
  await rig.app.answerBirthYear(2008);
  await rig.app.answerLevel('starting');
  await rig.app.nameBuddy('cat', 'Miko');
  await rig.app.plantSeed();
  await rig.app.setDailyGoal(10, true);
  await rig.app.answerReminder(null);

  rig.network.set(false);
  await renderRouter(appDir, { initialUrl: '/search' });
  await screen.findByTestId('HOME-05');

  await fireEvent.press(within(screen.getByTestId('search-scopes')).getByText('Formulas'));
  await fireEvent.changeText(screen.getByTestId('search-input-input'), 'two x plus one');
  expect(await screen.findByTestId('search-result-formula:fx.chapter-a.topic-a:fx.chapter-a.topic-a:dd:06')).toBeTruthy();
});

async function finishOnboarding() {
  await rig.app.boot();
  await rig.app.ensureSession();
  await rig.app.chooseLocale('en');
  await rig.app.answerGoal(['jee-main-2027'], null);
  await rig.app.answerBirthYear(2008);
  await rig.app.answerLevel('starting');
  await rig.app.nameBuddy('cat', 'Miko');
  await rig.app.plantSeed();
  await rig.app.setDailyGoal(10, true);
  await rig.app.answerReminder(null);
}

test('HOME-05 opens a palace result on its palace', async () => {
  await finishOnboarding();
  const stamp = new Date().toISOString();
  await rig.app.deps.stores.storage.palaces.put({ id: 'palace-1', name: 'Kitchen palace', template: 'home', pano_asset_id: null, created_at: stamp, updated_at: stamp, deleted_at: null });
  rig.network.set(false);
  await renderRouter(appDir, { initialUrl: '/search' });
  await screen.findByTestId('HOME-05');
  await fireEvent.press(within(screen.getByTestId('search-scopes')).getByText('Mine'));
  await fireEvent.changeText(screen.getByTestId('search-input-input'), 'kitchen');
  const push = jest.spyOn(router, 'push').mockImplementation(() => undefined);
  await fireEvent.press(await screen.findByTestId('search-result-palace:palace-1'));
  expect(push).toHaveBeenCalledWith('/palace/palace-1');
  push.mockRestore();
});

test('HOME-05 opens a custom deck result as a session for that deck', async () => {
  await finishOnboarding();
  const stamp = new Date().toISOString();
  await rig.app.deps.stores.storage.decks.put({ id: 'deck-1', owner_user_id: null, source: 'user', title: 'Physics deck', topic_id: 'fx.chapter-a.topic-a', share_code: null, is_public: false, started_at: null, created_at: stamp, updated_at: stamp, deleted_at: null });
  rig.network.set(false);
  await renderRouter(appDir, { initialUrl: '/search' });
  await screen.findByTestId('HOME-05');
  await fireEvent.press(within(screen.getByTestId('search-scopes')).getByText('Mine'));
  await fireEvent.changeText(screen.getByTestId('search-input-input'), 'physics');
  const push = jest.spyOn(router, 'push').mockImplementation(() => undefined);
  await fireEvent.press(await screen.findByTestId('search-result-deck:deck-1'));
  expect(push).toHaveBeenCalledWith({ pathname: '/review', params: { deck: 'deck-1' } });
  push.mockRestore();
});

async function putTextCard() {
  const stamp = new Date().toISOString();
  await rig.app.deps.stores.storage.decks.put({ id: 'deck-t', owner_user_id: null, source: 'user', title: 'Text deck', topic_id: null, share_code: null, is_public: false, started_at: null, created_at: stamp, updated_at: stamp, deleted_at: null });
  await rig.app.deps.stores.storage.cards.put({ id: 'card-t', deck_id: 'deck-t', kind: 'basic', front: { text: 'Quasar' }, back: { text: 'A bright core' }, image_asset_id: null, concept_id: null, source_ref: null, created_at: stamp, updated_at: stamp, deleted_at: null });
}

test('HOME-05 finds a card whose front is stored as { text }', async () => {
  await finishOnboarding();
  await putTextCard();
  rig.network.set(false);
  await renderRouter(appDir, { initialUrl: '/search' });
  await screen.findByTestId('HOME-05');
  await fireEvent.press(within(screen.getByTestId('search-scopes')).getByText('Mine'));
  await fireEvent.changeText(screen.getByTestId('search-input-input'), 'quasar');
  expect(await screen.findByTestId('search-result-card:card-t')).toBeTruthy();
});

test('HOME-05 stores no recent searches while search.recent_max is unset', async () => {
  await finishOnboarding();
  await putTextCard();
  rig.network.set(false);
  await renderRouter(appDir, { initialUrl: '/search' });
  await screen.findByTestId('HOME-05');
  await fireEvent.press(within(screen.getByTestId('search-scopes')).getByText('Mine'));
  await fireEvent.changeText(screen.getByTestId('search-input-input'), 'Text deck');
  await fireEvent.press(await screen.findByTestId('search-result-deck:deck-t'));
  expect(await rig.app.deps.stores.kv.get('search.recent')).toBe('[]');
});

test('HOME-05 keeps search.recent_max recent searches, when loaded and when stored', async () => {
  await finishOnboarding();
  await putTextCard();
  rig.app.flags = createFlags({ 'search.recent_max': 2 });
  await rig.app.deps.stores.kv.set('search.recent', JSON.stringify(['Newton', 'Kepler', 'Galileo']));
  rig.network.set(false);
  await renderRouter(appDir, { initialUrl: '/search' });
  const recent = await screen.findByTestId('search-recent');
  expect(rig.app.flags.get('search.recent_max')).toBe(2);
  expect(within(recent).getByText('Newton')).toBeTruthy();
  expect(within(recent).getByText('Kepler')).toBeTruthy();
  expect(within(recent).queryByText('Galileo')).toBeNull();
  await fireEvent.press(within(screen.getByTestId('search-scopes')).getByText('Mine'));
  await fireEvent.changeText(screen.getByTestId('search-input-input'), 'Text deck');
  await fireEvent.press(await screen.findByTestId('search-result-deck:deck-t'));
  expect(await rig.app.deps.stores.kv.get('search.recent')).toBe(JSON.stringify(['Text deck', 'Newton']));
});

test('HOME-05 trims the stored recent searches to search.recent_max when they load', async () => {
  await finishOnboarding();
  rig.app.flags = createFlags({ 'search.recent_max': 2 });
  await rig.app.deps.stores.kv.set('search.recent', JSON.stringify(['Newton', 'Kepler', 'Galileo']));
  rig.network.set(false);
  await renderRouter(appDir, { initialUrl: '/search' });
  await screen.findByTestId('search-recent');
  expect(await rig.app.deps.stores.kv.get('search.recent')).toBe(JSON.stringify(['Newton', 'Kepler']));
});

test('HOME-05 keeps the stored recent searches when search.recent_max is unset', async () => {
  await finishOnboarding();
  await rig.app.deps.stores.kv.set('search.recent', JSON.stringify(['Newton', 'Kepler', 'Galileo']));
  rig.network.set(false);
  await renderRouter(appDir, { initialUrl: '/search' });
  await screen.findByTestId('HOME-05');
  expect(await rig.app.deps.stores.kv.get('search.recent')).toBe(JSON.stringify(['Newton', 'Kepler', 'Galileo']));
});
