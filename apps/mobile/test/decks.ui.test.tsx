import { SrsScheduler } from '@smriti/app-core';
import { renderRouter, screen } from 'expo-router/testing-library';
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

test('deck screen gives an actionable empty state when no cards exist', async () => {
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
