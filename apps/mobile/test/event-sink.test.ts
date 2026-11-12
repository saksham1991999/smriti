import { eventSink } from '../src/services/lessons';
import { createTestApp } from './harness';

test('a lesson event survives one failed outbox write', async () => {
  const { app } = createTestApp();
  await app.boot();
  const record = jest.spyOn(app, 'recordEnvelope').mockRejectedValueOnce(new Error('database is locked'));
  const sink = eventSink(app);
  sink.push({ event_id: 'e1', type: 'lesson_started', payload: {}, occurred_at: new Date(0).toISOString(), tz: 'Asia/Kolkata' } as never);
  await sink.drain();
  expect(record).toHaveBeenCalledTimes(2);
  expect(await app.deps.stores.storage.outbox.count()).toBe(1);
  app.stop();
});
