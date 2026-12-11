import { submitExplanation } from '../src/features/feynman/services';
import { createTestApp } from './harness';

test('a crisis answer from the grader keeps its kind and helplines', async () => {
  const { app } = createTestApp();
  await app.boot();
  await app.ensureSession();
  const helpline = { name: 'Helpline', number: '100' };
  const post = jest.spyOn(app.api, 'POST').mockResolvedValue({ data: undefined, error: { code: 'feynman_safety', kind: 'crisis', helplines: [helpline] }, response: new Response(null, { status: 422 }) } as never);
  expect(await submitExplanation(app, 'concept-1', 'a short explanation', 'text')).toEqual({ kind: 'refused', crisis: true, helplines: [helpline] });
  post.mockRestore();
  app.stop();
});

test('a retry after a lost response sends the same attempt id and Idempotency-Key, and no text is kept', async () => {
  const { app } = createTestApp();
  await app.boot();
  await app.ensureSession();
  const graded = { data: { status: 'graded' }, error: undefined, response: new Response(null, { status: 200 }) };
  const post = jest.spyOn(app.api, 'POST').mockRejectedValueOnce(new Error('connection lost')).mockResolvedValue(graded as never);
  expect(await submitExplanation(app, 'concept-1', 'a short explanation', 'text')).toEqual({ kind: 'offline' });
  expect(await app.deps.stores.kv.get('feynman.pending.v1')).not.toContain('a short explanation');
  expect((await submitExplanation(app, 'concept-1', 'a short explanation', 'text')).kind).toBe('graded');
  await submitExplanation(app, 'concept-1', 'a short explanation', 'text');
  const sent = (i: number) => post.mock.calls[i]![1] as { body: { client_attempt_id: string }; headers: Record<string, string> };
  expect(sent(1).body.client_attempt_id).toBe(sent(0).body.client_attempt_id);
  expect(sent(1).headers['Idempotency-Key']).toBe(sent(0).headers['Idempotency-Key']);
  expect(sent(2).headers['Idempotency-Key']).not.toBe(sent(0).headers['Idempotency-Key']);
  post.mockRestore();
  app.stop();
});

test('a voice submit of the same text does not reuse the text attempt\'s Idempotency-Key', async () => {
  const { app } = createTestApp();
  await app.boot();
  await app.ensureSession();
  const graded = { data: { status: 'graded' }, error: undefined, response: new Response(null, { status: 200 }) };
  const post = jest.spyOn(app.api, 'POST').mockRejectedValueOnce(new Error('connection lost')).mockResolvedValue(graded as never);
  await submitExplanation(app, 'concept-1', 'a short explanation', 'text');
  await submitExplanation(app, 'concept-1', 'a short explanation', 'voice');
  const keys = post.mock.calls.map((c) => (c[1] as { headers: Record<string, string> }).headers['Idempotency-Key']);
  expect(keys[1]).not.toBe(keys[0]);
  post.mockRestore();
  app.stop();
});
