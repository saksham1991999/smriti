import { requestDataExport } from '../src/services/exports';
import { onboardAdult } from './features.helpers';
import { createTestApp } from './harness';

test('a retry after a lost response sends the same Idempotency-Key', async () => {
  const rig = createTestApp({ variant: 'all' });
  await onboardAdult(rig);
  expect(await rig.app.continueWithGoogle({ email: 'exports.retry@example.test', name: 'Exports' })).toEqual({ status: 'linked' });
  const post = jest.spyOn(rig.app.api, 'POST');
  post.mockRejectedValueOnce(new TypeError('Network request failed') as never);
  await expect(requestDataExport(rig.app)).rejects.toThrow('Network request failed');
  await requestDataExport(rig.app);
  const keys = post.mock.calls.map((call) => (call[1] as unknown as { params: { header: Record<string, string> } }).params.header['Idempotency-Key']);
  expect(keys).toHaveLength(2);
  expect(keys[1]).toBe(keys[0]);
  rig.app.stop();
});
