import { localDate, SrsScheduler } from '@smriti/app-core';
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

test('MEM-07 counts a deck due on the app clock, as Study does', async () => {
  await onboardAdult(rig);
  const stamp = new Date(rig.clock.now).toISOString();
  const scheduler = new SrsScheduler({ enableFuzz: false });
  await rig.app.deps.stores.storage.decks.put({ id: 'deck-c', owner_user_id: null, source: 'user', title: 'Deck C', topic_id: null, share_code: null, is_public: false, started_at: null, created_at: stamp, updated_at: stamp, deleted_at: null });
  await rig.app.deps.stores.storage.cards.put({ id: 'card-deck-c', deck_id: 'deck-c', kind: 'basic', front: 'Deck C card', back: 'Answer', image_asset_id: null, concept_id: null, source_ref: null, created_at: stamp, updated_at: stamp, deleted_at: null });
  // Due one hour after the app clock: not due now, but due on the real clock.
  await rig.app.deps.stores.storage.srs_cards.put({ ...scheduler.newCard('d:card-deck-c', rig.app.now()), deck_id: 'deck-c', topic_id: null, due_at: new Date(rig.clock.now + 3_600_000).toISOString() });
  await renderRouter(appDir, { initialUrl: '/decks' });
  expect(await screen.findByTestId('deck-deck-c', {}, { timeout: 10_000 })).toBeTruthy();
  expect(screen.queryByTestId('deck-study-deck-c')).toBeNull();
  expect(screen.getByText('1 due across your decks')).toBeTruthy();
});

test('MEM-07 offers no Study for a topic whose content is not on the device', async () => {
  await onboardAdult(rig);
  const scheduler = new SrsScheduler({ enableFuzz: false });
  await rig.app.deps.stores.storage.srs_cards.put({ ...scheduler.newCard('c:nowhere.topic:dd:01', rig.app.now()), topic_id: null, deck_id: null, due_at: '2000-01-01T00:00:00.000Z' });
  await renderRouter(appDir, { initialUrl: '/decks' });
  expect(await screen.findByTestId('deck-topic:nowhere.topic', {}, { timeout: 10_000 })).toBeTruthy();
  expect(screen.queryByTestId('deck-study-topic:nowhere.topic')).toBeNull();
  expect(screen.getByText('Needs internet')).toBeTruthy();
});

/** Leaves `left` cards under memory.daily_review_cap today: the day's reviewed count is in review-stats:{day} (reviews.ts). */
async function leaveUnderCap(left: number) {
  const day = localDate(rig.app.now(), rig.app.deps.timeZone());
  const reviewed = rig.app.flags.get('memory.daily_review_cap') - left;
  await rig.app.deps.stores.kv.set(`review-stats:${day}`, JSON.stringify({ reviewed, introduced: 0, durations: [] }));
}

async function seedTopicCards(counts: Record<string, number>) {
  const scheduler = new SrsScheduler({ enableFuzz: false });
  for (const [topic, n] of Object.entries(counts)) {
    for (let i = 1; i <= n; i++) {
      await rig.app.deps.stores.storage.srs_cards.put({ ...scheduler.newCard(`c:${topic}:dd:0${i}`, rig.app.now()), topic_id: null, deck_id: null, due_at: '2000-01-01T00:00:00.000Z' });
    }
  }
}

async function seedDeckCards(deckId: string, n: number) {
  const stamp = new Date(rig.clock.now).toISOString();
  const scheduler = new SrsScheduler({ enableFuzz: false });
  await rig.app.deps.stores.storage.decks.put({ id: deckId, owner_user_id: null, source: 'user', title: deckId, topic_id: null, share_code: null, is_public: false, started_at: null, created_at: stamp, updated_at: stamp, deleted_at: null });
  for (let i = 1; i <= n; i++) {
    await rig.app.deps.stores.storage.srs_cards.put({ ...scheduler.newCard(`d:${deckId}-${i}`, rig.app.now()), deck_id: deckId, topic_id: null, due_at: '2000-01-01T00:00:00.000Z' });
  }
}

test('MEM-07 Study all shows the capped queue count, not the sum of deck counts', async () => {
  await onboardAdult(rig);
  await leaveUnderCap(1);
  await seedDeckCards('deck-d', 3);
  await renderRouter(appDir, { initialUrl: '/decks' });
  expect(await screen.findByText('1 due across your decks', {}, { timeout: 10_000 })).toBeTruthy();
  expect(screen.queryByText('3 due across your decks')).toBeNull();
});

test('MEM-07 hides Study all once the daily cap is used up, and a deck still opens its own cards', async () => {
  await onboardAdult(rig);
  await leaveUnderCap(0);
  const stamp = new Date(rig.clock.now).toISOString();
  const scheduler = new SrsScheduler({ enableFuzz: false });
  await rig.app.deps.stores.storage.decks.put({ id: 'deck-e', owner_user_id: null, source: 'user', title: 'Deck E', topic_id: null, share_code: null, is_public: false, started_at: null, created_at: stamp, updated_at: stamp, deleted_at: null });
  await rig.app.deps.stores.storage.cards.put({ id: 'card-deck-e', deck_id: 'deck-e', kind: 'basic', front: 'Deck E card', back: 'Answer', image_asset_id: null, concept_id: null, source_ref: null, created_at: stamp, updated_at: stamp, deleted_at: null });
  await rig.app.deps.stores.storage.srs_cards.put({ ...scheduler.newCard('d:card-deck-e', rig.app.now()), deck_id: 'deck-e', topic_id: null, due_at: '2000-01-01T00:00:00.000Z' });
  await renderRouter(appDir, { initialUrl: '/decks' });
  expect(await screen.findByTestId('deck-study-deck-e', {}, { timeout: 10_000 })).toBeTruthy();
  expect(screen.queryByTestId('decks-study-all')).toBeNull();
  expect(screen.queryByTestId('decks-due')).toBeNull();
  await fireEvent.press(screen.getByTestId('deck-study-deck-e'));
  expect(await screen.findByText('Deck E card', {}, { timeout: 10_000 })).toBeTruthy();
});

test("MEM-07 topic counts are each topic's own queue", async () => {
  await onboardAdult(rig);
  await seedTopicCards({ 'nowhere.alpha': 2, 'nowhere.beta': 1 });
  await renderRouter(appDir, { initialUrl: '/decks' });
  await screen.findByTestId('deck-topic:nowhere.alpha', {}, { timeout: 10_000 });
  expect(screen.getByText(/· 2 due ·/)).toBeTruthy();
  expect(screen.getByText(/· 1 due ·/)).toBeTruthy();
});

test('MEM-07 topic counts keep the daily cap per topic, as queueOf does', async () => {
  await onboardAdult(rig);
  await leaveUnderCap(1);
  await seedTopicCards({ 'nowhere.alpha': 2, 'nowhere.beta': 2 });
  await renderRouter(appDir, { initialUrl: '/decks' });
  await screen.findByTestId('deck-topic:nowhere.alpha', {}, { timeout: 10_000 });
  expect(screen.getAllByText(/· 1 due ·/)).toHaveLength(2);
});

