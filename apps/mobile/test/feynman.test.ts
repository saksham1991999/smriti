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
