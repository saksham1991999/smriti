/**
 * Reviews on the device (MEM-01/03): the queue from `srs_cards`, card faces from the seed pack's
 * bundles, a rating that moves the FSRS schedule and writes `review_rated`, and the rescue set.
 */
import { SrsScheduler } from '@smriti/app-core';
import { createFlags } from '@smriti/config';

import { cardFace, Reviews, topicOfRef } from '../src/services/reviews';
import { widgetData } from '../src/services/widgetData';
import { createTestApp } from './harness';

test('a due content card is queued, shown from the bundle, rated and sent', async () => {
  const { app, clock } = createTestApp();
  await app.boot();
  await app.ensureSession();
  const s = new SrsScheduler({ enableFuzz: false });
  const now = clock.now;
  // One review card due yesterday, one not due for a week, one whose bundle isn't on the device.
  const due = { ...s.newCard('c:fx.chapter-a.topic-a:dd:01', now - 86_400_000), state: 2 as const, stability: 3, difficulty: 5, reps: 3, due_at: new Date(now - 86_400_000).toISOString(), last_review_at: new Date(now - 4 * 86_400_000).toISOString() };
  const later = { ...due, card_ref: 'c:fx.chapter-a.topic-b:dd:01', due_at: new Date(now + 7 * 86_400_000).toISOString() };
  const missing = { ...due, card_ref: 'c:nowhere.topic:dd:01' };
  await app.deps.stores.storage.srs_cards.putMany([due, later, missing]);

  const reviews = new Reviews(app);
  const q = await reviews.queue();
  expect(q.cards.map((c) => c.card_ref).sort()).toEqual(['c:fx.chapter-a.topic-a:dd:01', 'c:nowhere.topic:dd:01']);

  const face = await cardFace(app, due);
  expect(face).toMatchObject({ kind: 'content', front: 'Fixture title A1', back: 'Fixture body A1', topicId: 'fx.chapter-a.topic-a' });
  expect(await cardFace(app, missing)).toBeNull();
  expect(topicOfRef('question', 'q.fx.chapter-a.topic-a.0001')).toBe('fx.chapter-a.topic-a');

  const previews = reviews.preview(due);
  expect(previews.map((p) => p.label)).toEqual(['again', 'hard', 'good', 'easy']);
  expect(previews[3]!.intervalMs).toBeGreaterThan(previews[0]!.intervalMs);

  const next = await reviews.rate(due, 3, 'sure', 4200);
  expect(Date.parse(next.due_at)).toBeGreaterThan(now);
  expect(next.reps).toBe(4);
  const stored = await app.deps.stores.storage.srs_cards.get(due.card_ref);
  expect(stored!.due_at).toBe(next.due_at);
  const outbox = await app.deps.stores.storage.outbox.all();
  const rated = outbox.find((r) => r.type === 'review_rated');
  expect(rated?.payload).toMatchObject({ card_ref: due.card_ref, rating: 3, confidence: 'sure', ms_to_answer: 4200, fsrs_state: { reps: 4, state: 2 } });

  // Rated today: the queue no longer has it; the day's count went up.
  expect((await reviews.queue()).cards.map((c) => c.card_ref)).toEqual(['c:nowhere.topic:dd:01']);
  expect((await reviews.stats()).reviewed).toBe(1);

  // The rescue takes due cards first, then the ones closest to due.
  const rescue = await reviews.session('rescue');
  expect(rescue.length).toBe(3);
  app.stop();
});

test('review cards queued by placement show readable questions, summaries and formulas', async () => {
  const { app, clock } = createTestApp();
  await app.boot();
  try {
    const scheduler = new SrsScheduler({ enableFuzz: false });
    for (const id of ['04', '05', '06', '07', '08', '09', '11']) {
      const face = await cardFace(app, scheduler.newCard(`c:fx.chapter-a.topic-a:dd:${id}`, clock.now));
      expect(face?.front).toBeTruthy();
      expect(face?.back).toBeTruthy();
    }
  } finally { app.stop(); }
});

const DAY_MS = 86_400_000;

test('a topic session takes its own cards before the daily cap', async () => {
  const { app, clock } = createTestApp();
  await app.boot();
  app.flags = createFlags({ 'memory.daily_review_cap': 2 });
  const s = new SrsScheduler({ enableFuzz: false });
  const review = (ref: string, stability: number, lastDaysAgo: number) => ({
    ...s.newCard(ref, clock.now),
    state: 2 as const,
    stability,
    difficulty: 5,
    reps: 3,
    due_at: new Date(clock.now - DAY_MS).toISOString(),
    last_review_at: new Date(clock.now - lastDaysAgo * DAY_MS).toISOString(),
  });
  // Topic b's weak cards sort first in the day's order, so a cap of 2 fills with them.
  await app.deps.stores.storage.srs_cards.putMany([
    review('c:fx.chapter-a.topic-b:dd:01', 2, 6),
    review('c:fx.chapter-a.topic-b:dd:02', 2, 6),
    review('c:fx.chapter-a.topic-a:dd:01', 300, 1),
    review('c:fx.chapter-a.topic-a:dd:02', 300, 1),
  ]);
  const reviews = new Reviews(app);
  expect((await reviews.queue()).cards.map((c) => c.card_ref)).toEqual(['c:fx.chapter-a.topic-b:dd:01', 'c:fx.chapter-a.topic-b:dd:02']);
  expect((await reviews.session('normal', { topic: 'fx.chapter-a.topic-a' })).map((c) => c.card_ref).sort()).toEqual(['c:fx.chapter-a.topic-a:dd:01', 'c:fx.chapter-a.topic-a:dd:02']);
  app.stop();
});

test('a deck session leaves out a card buried until tomorrow', async () => {
  const { app, clock } = createTestApp();
  await app.boot();
  const s = new SrsScheduler({ enableFuzz: false });
  const card = (ref: string, buriedUntil: string | null) => ({
    ...s.newCard(ref, clock.now),
    deck_id: 'deck-1',
    state: 2 as const,
    stability: 3,
    difficulty: 5,
    reps: 3,
    due_at: new Date(clock.now - DAY_MS).toISOString(),
    last_review_at: new Date(clock.now - 4 * DAY_MS).toISOString(),
    buried_until: buriedUntil,
  });
  // The clock is 30 Oct 2026, 10:00 IST, so "tomorrow" is 31 Oct.
  await app.deps.stores.storage.srs_cards.putMany([card('d:card-a', null), card('d:card-b', '2026-10-31')]);
  const reviews = new Reviews(app);
  expect((await reviews.session('normal', { deck: 'deck-1' })).map((c) => c.card_ref)).toEqual(['d:card-a']);
  app.stop();
});

test('the widget counts the review queue, not every card due today', async () => {
  const { app, clock } = createTestApp();
  await app.boot();
  await app.ensureSession();
  const s = new SrsScheduler({ enableFuzz: false });
  const now = clock.now;
  const due = { ...s.newCard('c:fx.chapter-a.topic-a:dd:01', now - 86_400_000), state: 2 as const, stability: 3, difficulty: 5, reps: 3, due_at: new Date(now - 86_400_000).toISOString(), last_review_at: new Date(now - 4 * 86_400_000).toISOString() };
  const buried = { ...due, card_ref: 'c:fx.chapter-a.topic-b:dd:01', buried_until: '2026-10-31' };
  await app.deps.stores.storage.srs_cards.putMany([due, buried]);
  expect((await widgetData(app)).dueCards).toBe((await new Reviews(app).queue()).cards.length);
  expect((await widgetData(app)).dueCards).toBe(1);
  app.stop();
});

test('a return after 30 days gets a short first comeback session', async () => {
  const { app, clock } = createTestApp();
  await app.boot();
  await app.ensureSession();
  const s = new SrsScheduler({ enableFuzz: false });
  const now = clock.now;
  const due = { ...s.newCard('c:fx.chapter-a.topic-a:dd:01', now - 86_400_000), state: 2 as const, stability: 3, difficulty: 5, reps: 3, due_at: new Date(now - 86_400_000).toISOString(), last_review_at: new Date(now - 4 * 86_400_000).toISOString() };
  await app.deps.stores.storage.srs_cards.putMany([due]);
  // The last active day was 35 days ago (2026-09-25 in the test clock's zone).
  await app.deps.stores.kv.set('review-history', JSON.stringify({ '2026-09-25': 12 }));
  const plan = await new Reviews(app).buildPlan();
  expect(plan.firstSession).toEqual(['c:fx.chapter-a.topic-a:dd:01']);
  app.stop();
});
