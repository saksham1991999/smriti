import { SrsScheduler } from '@smriti/app-core';
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import path from 'node:path';

import { provideAppForTests } from '../src/services/device';
import { createTestApp, type TestRig } from './harness';

jest.setTimeout(60_000);

const appDir = path.join(__dirname, '..', 'app');
const DAY = 86_400_000;
let rig: TestRig;

beforeEach(() => {
  rig = createTestApp({ variant: 'all' });
  provideAppForTests(rig.app);
});

afterEach(() => {
  rig.app.stop();
  provideAppForTests(null);
});

test('the comeback plan has one Revise button per relearn topic, and each opens Quick Revision of its own topic', async () => {
  await rig.app.boot();
  await rig.app.ensureSession();
  const s = new SrsScheduler({ enableFuzz: false });
  const now = rig.clock.now;
  // Two topics with very faded cards: their relearn groups must each get a button.
  const faded = (ref: string) => ({ ...s.newCard(ref, now - 90 * DAY), state: 2 as const, stability: 0.2, difficulty: 5, reps: 4, elapsed_days: 90, scheduled_days: 1, topic_id: ref.split(':')[1], due_at: new Date(now - DAY).toISOString(), last_review_at: new Date(now - 90 * DAY).toISOString() });
  await rig.app.deps.stores.storage.srs_cards.putMany([faded('c:fx.chapter-a.topic-a:dd:01'), faded('c:fx.chapter-a.topic-b:dd:01')]);
  const r = renderRouter(appDir, { initialUrl: '/comeback' });
  await waitFor(() => expect(screen.getByTestId('comeback-relearn-fx.chapter-a.topic-a')).toBeTruthy());
  expect(screen.getByTestId('comeback-relearn-fx.chapter-a.topic-b')).toBeTruthy();
  fireEvent.press(screen.getByTestId('comeback-relearn-fx.chapter-a.topic-b'));
  await waitFor(() => expect(r.getPathname()).toBe('/lesson/fx.chapter-a.topic-b'));
  expect(r.getSearchParams()).toMatchObject({ mode: 'quick_revision' });
});
