import { createVoiceSession, provideVoiceTransport } from '../src/features/voice/session';
import { createTestApp } from './harness';

test('end() during the quota check, then start() again, connects one session only', async () => {
  const { app } = createTestApp();
  await app.boot();
  jest.spyOn(app, 'ensureSession').mockResolvedValue(undefined as never);
  let release!: () => void;
  const quotaReady = new Promise<void>((r) => { release = r; });
  const quota = { available: true, reason: null, remaining_seconds: null };
  jest.spyOn(app.api, 'GET').mockImplementation((async () => { await quotaReady; return { data: quota }; }) as never);
  jest.spyOn(app.api, 'POST').mockImplementation((async () => ({ data: { id: 's1', max_seconds: 60, quota } })) as never);
  const connect = jest.fn(async () => undefined);
  provideVoiceTransport(app, { available: true, connect, setMuted: () => undefined, close: () => undefined });
  const voice = createVoiceSession(app);
  const first = voice.start();
  await voice.end();
  const second = voice.start();
  release();
  await Promise.all([first, second]);
  expect(connect).toHaveBeenCalledTimes(1);
  expect(voice.store.getState().kind).toBe('live');
  await voice.end();
  app.stop();
});
