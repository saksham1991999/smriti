import { SrsScheduler } from '@smriti/app-core';
import { fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import path from 'node:path';

import { provideAppForTests } from '../src/services/device';
import { onboardAdult } from './features.helpers';
import { createTestApp, type TestRig } from './harness';

const appDir = path.join(__dirname, '..', 'app');
let rig: TestRig;

beforeEach(() => {
  rig = createTestApp({ variant: 'all' });
  provideAppForTests(rig.app);
});

afterEach(() => {
  rig.app.stop();
  provideAppForTests(null);
});

test('deck screen shows the MEM-07 empty state when no own deck exists', async () => {
  await onboardAdult(rig);
  rig.network.set(false);
  await renderRouter(appDir, { initialUrl: '/decks' });
  await screen.findByTestId('MEM-07', {}, { timeout: 10_000 });
  expect(screen.getByTestId('decks-offline')).toBeTruthy();
  expect(await screen.findByText('No decks of your own yet. Make one for anything you want to remember.', {}, { timeout: 10_000 })).toBeTruthy();
});

test('MEM-07 groups a scheduled card by the topic in its card_ref', async () => {
  await onboardAdult(rig);
  const topic = rig.app.deps.content.subjects('en', rig.app.examProfileId())[0]!.chapters[0]!.topics[0]!;
  const card = new SrsScheduler({ enableFuzz: false }).newCard(`c:${topic.id}:dd:01`, rig.app.now());
  await rig.app.deps.stores.storage.srs_cards.put({ ...card, topic_id: null, deck_id: null, due_at: '2000-01-01T00:00:00.000Z' });
  await renderRouter(appDir, { initialUrl: '/decks' });
  expect(await screen.findByTestId(`deck-topic:${topic.id}`, {}, { timeout: 10_000 })).toBeTruthy();
  expect(screen.getByTestId(`deck-study-topic:${topic.id}`)).toBeTruthy();
});

test('Study on an own deck opens a session of that deck only', async () => {
  await onboardAdult(rig);
  const stamp = new Date().toISOString();
  const scheduler = new SrsScheduler({ enableFuzz: false });
  for (const [id, title, front] of [['deck-a', 'Deck A', 'Deck A card'], ['deck-b', 'Deck B', 'Deck B card']] as const) {
    await rig.app.deps.stores.storage.decks.put({ id, owner_user_id: null, source: 'user', title, topic_id: null, share_code: null, is_public: false, started_at: null, created_at: stamp, updated_at: stamp, deleted_at: null });
    await rig.app.deps.stores.storage.cards.put({ id: `card-${id}`, deck_id: id, kind: 'basic', front, back: 'Answer', image_asset_id: null, concept_id: null, source_ref: null, created_at: stamp, updated_at: stamp, deleted_at: null });
    await rig.app.deps.stores.storage.srs_cards.put({ ...scheduler.newCard(`d:card-${id}`, rig.app.now()), deck_id: id, topic_id: null, due_at: '2000-01-01T00:00:00.000Z' });
  }
  await renderRouter(appDir, { initialUrl: '/decks' });
  await fireEvent.press(await screen.findByTestId('deck-study-deck-a', {}, { timeout: 10_000 }));
  expect(await screen.findByText('Deck A card', {}, { timeout: 10_000 })).toBeTruthy();
  expect(screen.getByText('1/1')).toBeTruthy();
  expect(screen.queryByText('Deck B card')).toBeNull();
});
