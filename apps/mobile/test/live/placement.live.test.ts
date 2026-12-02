import { devIdToken } from '@smriti/app-core';
import { currentCard, LessonSession } from '@smriti/lesson-core';

import { preparePlacement, savePlacement } from '../../src/services/checks';
import { cardFace } from '../../src/services/reviews';
import { eventSink } from '../../src/services/lessons';
import { createTestApp } from '../harness';
import { rightAnswer } from '../play';
import { nodeFetch } from './node-fetch';

const base = process.env.SMRITI_LIVE_API;
const live = base ? test : test.skip;

live('placement marks and review cards sync to a second device and a redo clears the mark', async () => {
  const identity = { email: `placement-${Date.now()}@example.test`, name: 'Learner' };
  const first = createTestApp({ live: { baseUrl: base!, fetch: nodeFetch } });
  const second = createTestApp({ live: { baseUrl: base!, fetch: nodeFetch } });
  try {
    await first.app.boot();
    await first.app.ensureSession();
    expect((await first.app.continueWithGoogle(identity)).status).toBe('linked');
    const subject = first.app.deps.content.subjects('en', first.app.examProfileId())[0]!;
    const prepared = preparePlacement(first.app, subject.id)!;
    const play = async (correct: boolean) => {
      const sink = eventSink(first.app);
      const session = new LessonSession({ config: prepared.config, clock: () => first.app.now(), tz: 'Asia/Kolkata', newId: first.app.newId, onEvent: sink.push });
      session.dispatch({ type: 'start', plan: prepared.plan });
      for (let i = 0; i < 100 && session.state.phase !== 'complete'; i++) {
        const state = session.state;
        if (state.phase === 'question') {
          if (correct) session.dispatch({ type: 'submit', answer: rightAnswer(currentCard(state)!.question!), confidence: 'sure' });
          else session.dispatch({ type: 'dont_know' });
        } else if (state.phase === 'card') session.dispatch({ type: 'next' });
        else session.dispatch({ type: 'continue' });
      }
      expect(session.state.phase).toBe('complete');
      await sink.drain();
      return session.state;
    };
    first.network.set(false);
    await savePlacement(first.app, prepared, await play(true));
    first.network.set(true);
    expect((await first.app.sync.flush()).rejected).toBe(0);
    expect(await first.app.deps.stores.storage.outbox.count()).toBe(0);
    await second.app.auth.signInWithIdToken({ provider: 'google', idToken: devIdToken(identity), nonce: 'test' });
    await second.app.boot();
    await second.app.sync.pullState({ full: true });
    expect(second.app.store.getState().streak?.today_qualified).toBe(false);
    const topic = subject.chapters[0]!.topics[0]!.id;
    expect((await second.app.deps.stores.storage.topic_status.get(topic))?.learned_via).toBe('placement');
    expect(await second.app.deps.stores.storage.topic_status.get(subject.id)).toBeUndefined();
    const cards = (await second.app.deps.stores.storage.srs_cards.all()).filter((card) => card.card_ref.startsWith(`c:${topic}:`));
    expect(cards.length).toBeGreaterThan(0);
    expect((await cardFace(second.app, cards[0]!))?.front).toBeTruthy();
    first.network.set(false);
    await savePlacement(first.app, prepared, await play(false));
    first.network.set(true);
    expect((await first.app.sync.flush()).rejected).toBe(0);
    await second.app.sync.pullState({ full: true });
    expect((await second.app.deps.stores.storage.topic_status.get(topic))?.status).toBe('not_started');
  } finally { first.app.stop(); second.app.stop(); }
}, 30_000);
