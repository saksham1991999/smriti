import { analyticsTransport } from '../src/analytics/transport';

const opts = { url: 'https://api.test/v1/analytics/events', variant: 'jee', platform: 'ios', deviceId: 'd1', appVersion: '1.0.0' };

test('sends through the injected fetch with the bearer and device headers', async () => {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const t = analyticsTransport({
    ...opts,
    token: async () => 'tok',
    fetch: async (url, init) => {
      calls.push({ url, headers: init?.headers as Record<string, string> });
      return { ok: true, status: 202, json: async () => ({}), text: async () => '', headers: { get: () => null } };
    },
  });
  await t?.send([]);
  expect(calls).toHaveLength(1);
  expect(calls[0]?.headers).toMatchObject({ Authorization: 'Bearer tok', 'X-Device-Id': 'd1', 'X-App-Variant': 'jee' });
});

test('keeps the batch when there is no session yet', async () => {
  const t = analyticsTransport({ ...opts, token: async () => null, fetch: async () => { throw new Error('not called'); } });
  await expect(t?.send([])).rejects.toThrow('analytics no_session');
});
